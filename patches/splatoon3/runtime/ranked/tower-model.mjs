// Static presentation only: the existing deck, paint face, route and colliders
// remain owned by RankedWorld. No actor, rule state or per-frame allocation.
//
// Official Splatoon 3 v11.3.0 Tower Control (ガチヤグラ / Obj_VictoryLift) dimensions:
//   Source 1: Leanny/splat3@7280ff9cde8bb1c5dcef46c700c326471584d2e6
//             data/mush/1130/ActorInfo.json (Gachiyagura_2M / 3M / 4M ModelAabbMin/Max)
//   Source 2: Nintendo Obj_VictoryLift{2M,3M,4M}.dae sub-mesh geometry (verified to
//             6 decimal places against ActorInfo.json AABB: X=[-2.273616, +2.272990],
//             Z=[-2.269592, +2.268901], Y=[0.0, 6.079144] for Obj_VictoryLift3M).
//   All dimensions below are exact metres (10 DU = 1.0 m) relative to walkable deck y = 0.
export const SPLATOON3_TOWER_DIMENSIONS = Object.freeze({
  referenceVersion: '11.3.0',
  sourceCommit: '7280ff9cde8bb1c5dcef46c700c326471584d2e6',
  sourceId: 'data/mush/1130/ActorInfo.json',
  outerHalfX: 2.2733,         // Obj_VictoryLift3M X: [-2.2736156, +2.27299] (width 4.5466056 m)
  outerHalfZ: 2.2692,         // Obj_VictoryLift3M Z: [-2.2695916, +2.268901] (depth 4.5384926 m)
  grateFlatHalf: 1.7911,      // M_Guard01 outer rim flat face half-width (corner chamfer 0.4822 m)
  grateInnerFrameHalf: 2.1277,// M_Guard01 outer bumper frame inner edge
  grateUndersideY: -0.2802,   // M_Guard01 grate frame underside (2.7198 - 3.0)
  grateLipTopY: 0.0597,       // M_Guard01 outer rim lip top (3.0597 - 3.0)
  pedestalHalf: 1.5000,       // M_VictoryLift solid pedestal half-width (3.0000 m x 3.0000 m)
  pedestalFlatHalf: 1.3700,   // M_VictoryLift flat face half-width (corner chamfer 0.1300 m)
  strutCollarHalf: 1.5625,    // M_VictoryLift under-deck strut collar half-width
  strutCollarBottomY: -1.0000,// M_VictoryLift strut collar bottom (2.0000 - 3.0)
  strutCollarTopY: -0.6000,   // M_VictoryLift strut collar top (2.4000 - 3.0)
  strutAnchorY: -0.9018,      // M_Guard01 diagonal strut lower anchor Y (2.0982 - 3.0)
  strutAnchorHalf: 1.5180,    // M_Guard01 diagonal strut lower anchor depth
  strutAnchorOffset: 0.9410,  // M_Guard01 diagonal strut lateral offset (2 per face, 8 total)
  boardHalf: 1.45065,         // M_board3M illuminated side panel half-width
  boardTopY: -0.18465,        // M_board3M top (2.81535 - 3.0)
  boardBottomY: -2.73713,     // M_board3M bottom (0.26287 - 3.0)
  pedestalHeights: Object.freeze({ '2M': 2.0, '3M': 3.0, '4M': 4.0 }),
  defaultPedestalHeight: 3.0, // Gachiyagura_3M standard variant
  poleCollarHalf: 0.3849,     // M_Guard01 pole base collar half-width
  poleCollarTopY: 0.2138,     // M_Guard01 pole base collar top (3.2138 - 3.0)
  poleShaftHalf: 0.3500,      // M_Guard pole shaft half-width (0.7000 m x 0.7000 m)
  poleShaftFlatHalf: 0.2625,  // M_Guard pole shaft flat face half-width (r = 0.4375 m)
  poleShaftTopY: 2.2862,      // M_Guard pole shaft top (5.2862 - 3.0)
  beaconHalf: 0.5150,         // M_Guard01 upper beacon/crown half-width (r = 0.6568 m)
  beaconBottomY: 2.2862,      // M_Guard01 beacon lower ring (5.2862 - 3.0)
  beaconTopY: 2.5218,         // M_Guard01 beacon upper cap (5.5218 - 3.0)
  spireMidY: 2.4980,          // M_Guard tapered spire mid Y (5.4980 - 3.0)
  spireMidHalf: 0.2728,       // M_Guard tapered spire mid half-width
  spireTopY: 2.8580,          // M_Guard tapered spire top Y (5.8580 - 3.0)
  spireTopHalf: 0.0273,       // M_Guard tapered spire top half-width
  finialRadius: 0.0780,       // M_Guard01 finial tip radius
  finialTopY: 3.0791435,      // ActorInfo.json Gachiyagura_3M ModelAabbMax.Y (6.0791435) - 3.0
  totalHeight2M: 5.079144,    // ActorInfo.json Gachiyagura_2M ModelAabbMax.Y
  totalHeight3M: 6.0791435,   // ActorInfo.json Gachiyagura_3M ModelAabbMax.Y
  totalHeight4M: 7.101354,    // ActorInfo.json Gachiyagura_4M ModelAabbMax.Y
});

export function createTowerModel(
  THREE,
  halfWidth = SPLATOON3_TOWER_DIMENSIONS.outerHalfX,
  halfLength = SPLATOON3_TOWER_DIMENSIONS.outerHalfZ,
  pedestalHeight = SPLATOON3_TOWER_DIMENSIONS.defaultPedestalHeight,
) {
  const D = SPLATOON3_TOWER_DIMENSIONS;
  const positions = [], normals = [], colors = [];
  const brightCap = new THREE.Color(0xe4eaef);
  const silverRim = new THREE.Color(0xc2ccd4);
  const poleLight = new THREE.Color(0xb6c0c8);
  const poleBody = new THREE.Color(0x9ea8b0);
  const pedPanel = new THREE.Color(0x64707a);
  const grateVoid = new THREE.Color(0x3a434c);
  const darkSteel = new THREE.Color(0x2a3138);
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
  // Exact 8-sided chamfered rectangular prism (matches M_VictoryLift & M_Guard cross-sections).
  function chamferPrism(yBot, yTop, hxBot, hzBot, fxBot, fzBot, hxTop, hzTop, fxTop, fzTop, tint, capTop = true, capBot = true) {
    const ring = (y, hx, hz, fx, fz) => [
      [-fx, y,  hz], [ fx, y,  hz],
      [ hx, y,  fz], [ hx, y, -fz],
      [ fx, y, -hz], [-fx, y, -hz],
      [-hx, y, -fz], [-hx, y,  fz],
    ];
    const b = ring(yBot, hxBot, hzBot, fxBot, fzBot);
    const t = ring(yTop, hxTop, hzTop, fxTop, fzTop);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      quad(b[i], b[j], t[j], t[i], tint);
    }
    if (capTop) {
      const cTop = [0, yTop, 0];
      for (let i = 0; i < 8; i++) tri(cTop, t[i], t[(i + 1) % 8], tint);
    }
    if (capBot) {
      const cBot = [0, yBot, 0];
      for (let i = 0; i < 8; i++) tri(cBot, b[(i + 1) % 8], b[i], tint);
    }
  }

  // Exact official scale factors: 1.0 when called with Obj_VictoryLift3M defaults.
  const sx = halfWidth / D.outerHalfX;
  const sz = halfLength / D.outerHalfZ;
  const sXZ = Math.min(sx, sz);
  const pedH = Math.max(0.36, Number.isFinite(pedestalHeight) ? pedestalHeight : D.defaultPedestalHeight);
  // Pole height stays 1:1 official (finialTopY = 3.0791435 m) on standard towers;
  // only scales down proportionally when a legacy stage forces halfWidth < outerHalfX.
  const sY = Math.min(1, sXZ);

  // === 1. Center Pole & Beacon (M_Guard + M_Guard01 exact coordinates) ===
  const collarH = D.poleCollarTopY * sY;
  const collarHalf = D.poleCollarHalf * sXZ;
  const collarFlat = collarHalf * (D.poleShaftFlatHalf / D.poleShaftHalf);
  const shaftHalf = D.poleShaftHalf * sXZ;
  const shaftFlat = D.poleShaftFlatHalf * sXZ;
  const shaftTopY = D.poleShaftTopY * sY;

  // Off-white chamfered pole base collar: y = 0.002 .. +0.2138 m
  chamferPrism(0.002, collarH * 0.55, collarHalf, collarHalf, collarFlat, collarFlat,
    collarHalf * 0.94, collarHalf * 0.94, collarFlat * 0.94, collarFlat * 0.94, brightCap, false, true);
  chamferPrism(collarH * 0.55, collarH, collarHalf * 0.94, collarHalf * 0.94, collarFlat * 0.94, collarFlat * 0.94,
    shaftHalf * 1.03, shaftHalf * 1.03, shaftFlat * 1.03, shaftFlat * 1.03, silverRim, false, false);

  // Exact 8-sided chamfered square matte cool-grey pole shaft: y = +0.2138 .. +2.2862 m (0.7000 m wide)
  chamferPrism(collarH, shaftTopY, shaftHalf, shaftHalf, shaftFlat, shaftFlat,
    shaftHalf, shaftHalf, shaftFlat, shaftFlat, poleBody, false, false);

  // Upper beacon / guard crown collar (M_Guard01): y = +2.2862 .. +2.5218 m, half = 0.5150 m
  const beaconBotY = D.beaconBottomY * sY;
  const beaconTopY = D.beaconTopY * sY;
  const beaconMidY = beaconBotY + (beaconTopY - beaconBotY) * 0.58;
  const beaconHalf = D.beaconHalf * sXZ;
  const beaconFlat = beaconHalf * 0.72;
  chamferPrism(beaconBotY, beaconMidY, shaftHalf * 1.04, shaftHalf * 1.04, shaftFlat * 1.04, shaftFlat * 1.04,
    beaconHalf, beaconHalf, beaconFlat, beaconFlat, darkSteel, false, true);
  chamferPrism(beaconMidY, beaconTopY, beaconHalf, beaconHalf, beaconFlat, beaconFlat,
    beaconHalf * 0.92, beaconHalf * 0.92, beaconFlat * 0.92, beaconFlat * 0.92, poleLight, true, false);

  // Tapered upper spire (M_Guard): y = +2.2862 .. +2.4980 .. +2.8580 m
  const spireMidY = D.spireMidY * sY;
  const spireTopY = D.spireTopY * sY;
  const spireMidHalf = D.spireMidHalf * sXZ;
  const spireMidFlat = spireMidHalf * 0.813;
  const spireTopHalf = D.spireTopHalf * sXZ;
  const spireTopFlat = spireTopHalf * 0.813;
  chamferPrism(spireMidY, spireTopY, spireMidHalf, spireMidHalf, spireMidFlat, spireMidFlat,
    spireTopHalf, spireTopHalf, spireTopFlat, spireTopFlat, darkSteel, true, false);

  // 4 Open slender dark-metal antenna struts framing the spire: y = beaconTopY .. spireTopY
  for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
    bar(
      [dx * beaconHalf * 0.74, beaconTopY - 0.01 * sY, dz * beaconHalf * 0.74],
      [dx * (spireTopHalf + 0.025 * sXZ), spireTopY, dz * (spireTopHalf + 0.025 * sXZ)],
      0.018 * sXZ,
      darkSteel,
      4,
    );
  }

  // Finial antenna tip (M_Guard01): y = +2.8580 .. +3.0791435 m, r = 0.0780 m
  const finialTopY = D.finialTopY * sY;
  const finialH = Math.max(0.02, finialTopY - spireTopY);
  const finialR = D.finialRadius * sXZ;
  cyl(0, spireTopY + finialH * 0.35, 0, finialR * 0.65, finialR * 0.95, finialH * 0.70, 8, darkSteel);
  cyl(0, finialTopY - finialH * 0.15, 0, finialR * 0.45, finialR * 0.70, finialH * 0.30, 8, apexAccent);

  // === 2. Wide Overhanging Perforated Metal Grate Rim & Chamfered Silver Corner Caps (M_Guard01) ===
  const pedHalfX = D.pedestalHalf * sx;
  const pedHalfZ = D.pedestalHalf * sz;
  const pedFlatX = D.pedestalFlatHalf * sx;
  const pedFlatZ = D.pedestalFlatHalf * sz;
  const outerFlatX = D.grateFlatHalf * sx;
  const outerFlatZ = D.grateFlatHalf * sz;
  const rimThickX = Math.max(0.04, (D.outerHalfX - D.grateInnerFrameHalf) * sx);
  const rimThickZ = Math.max(0.04, (D.outerHalfZ - D.grateInnerFrameHalf) * sz);
  const grateDepth = Math.min(Math.abs(D.grateUndersideY) * Math.min(1, pedH / 1.0), pedH * 0.65);
  const rimTopY = Math.min(0.0038, D.grateLipTopY * 0.06); // keep non-coplanar with y=0 paint layer & < 0.009
  const rimBotY = -grateDepth;
  const rimH = rimTopY - rimBotY;
  const rimMidY = (rimTopY + rimBotY) * 0.5;

  // Outer bumper frame along all 4 straight faces (exact flat span outerFlatX/Z)
  const spanX = outerFlatX * 2;
  const spanZ = outerFlatZ * 2;
  for (const side of [-1, 1]) {
    box(0, rimMidY, side * (halfLength - rimThickZ * 0.5), spanX, rimH, rimThickZ, silverRim);
    box(side * (halfWidth - rimThickX * 0.5), rimMidY, 0, rimThickX, rimH, spanZ, silverRim);
    // Crisp bright inner curb separating 3.0m solid deck from 0.77m overhanging metal grate
    const curbH = rimH * 0.80;
    const curbY = rimTopY - curbH * 0.5;
    box(0, curbY, side * (pedHalfZ + rimThickZ * 0.3), (pedHalfX + rimThickX * 0.6) * 2, curbH, rimThickZ * 0.6, brightCap);
    box(side * (pedHalfX + rimThickX * 0.3), curbY, 0, rimThickX * 0.6, curbH, (pedHalfZ - rimThickZ * 0.3) * 2, brightCap);
  }

  // 4 Bright Silver Chamfered Corner Caps spanning (outerFlat -> halfWidth), +0.002 above rim (< 0.009 paint layer)
  const capTopY = rimTopY + 0.002;
  for (const cx of [-1, 1]) for (const cz of [-1, 1]) {
    const p0 = [cx * outerFlatX, capTopY, cz * halfLength];
    const p1 = [cx * halfWidth, capTopY, cz * outerFlatZ];
    const p2 = [cx * pedHalfX, capTopY, cz * pedHalfZ];
    const p3 = [cx * outerFlatX, capTopY, cz * pedHalfZ];
    const p4 = [cx * pedHalfX, capTopY, cz * outerFlatZ];
    const b0 = [p0[0], rimBotY, p0[2]], b1 = [p1[0], rimBotY, p1[2]];
    const b2 = [p2[0], rimBotY, p2[2]], b3 = [p3[0], rimBotY, p3[2]], b4 = [p4[0], rimBotY, p4[2]];
    // Enforce exact +Y top normals and -Y bottom normals for all 4 quadrants.
    if (cx * cz > 0) {
      tri(p2, p4, p0, brightCap); tri(p2, p0, p1, brightCap); tri(p2, p1, p3, brightCap);
      quad(b0, b1, p1, p0, brightCap);
      tri(b2, b0, b4, darkSteel); tri(b2, b1, b0, darkSteel); tri(b2, b3, b1, darkSteel);
    } else {
      tri(p2, p0, p4, brightCap); tri(p2, p1, p0, brightCap); tri(p2, p3, p1, brightCap);
      quad(b1, b0, p0, p1, brightCap);
      tri(b2, b4, b0, darkSteel); tri(b2, b0, b1, darkSteel); tri(b2, b1, b3, darkSteel);
    }
  }

  // Perforated metal grate channel spanning pedHalf -> outerInnerFrame (0.6277 m wide on 3M)
  const grateSpanX = Math.max(0.08, (halfWidth - rimThickX) - pedHalfX);
  const grateSpanZ = Math.max(0.08, (halfLength - rimThickZ) - pedHalfZ);
  const grateMidX = pedHalfX + grateSpanX * 0.5;
  const grateMidZ = pedHalfZ + grateSpanZ * 0.5;
  const barH = Math.min(0.042, rimH * 0.35);
  const barY = rimTopY - barH * 0.5 - 0.0006;
  const voidY = rimBotY + rimH * 0.25;
  const voidH = Math.max(0.02, rimH * 0.30);

  const grateLenX = pedHalfX * 2;
  const grateLenZ = pedHalfZ * 2;
  for (const side of [-1, 1]) {
    // Dark recessed shadow plate under the perforated grate openings (trimmed clear of corner caps)
    box(0, voidY, side * grateMidZ, grateLenX, voidH, grateSpanZ * 0.94, grateVoid);
    box(side * grateMidX, voidY, 0, grateSpanX * 0.94, voidH, grateLenZ, grateVoid);
    // Longitudinal grate mid-bar (2-row mesh grid)
    box(0, barY, side * grateMidZ, grateLenX, barH, 0.036 * sz, silverRim);
    box(side * grateMidX, barY, 0, 0.036 * sx, barH, grateLenZ, silverRim);
  }
  const ribCount = 5;
  for (let i = 1; i <= ribCount; i++) {
    const gx = -pedHalfX + (grateLenX * i) / (ribCount + 1);
    const gz = -pedHalfZ + (grateLenZ * i) / (ribCount + 1);
    box(gx, barY,  grateMidZ, 0.034 * sx, barH, grateSpanZ, silverRim);
    box(gx, barY, -grateMidZ, 0.034 * sx, barH, grateSpanZ, silverRim);
    box( grateMidX, barY, gz, grateSpanX, barH, 0.034 * sz, silverRim);
    box(-grateMidX, barY, gz, grateSpanX, barH, 0.034 * sz, silverRim);
  }

  // === 3. Solid Chamfered Pedestal (M_VictoryLift: 3.0000 m x 3.0000 m x pedH) ===
  const pedTopY = -0.004;
  const pedBotY = -pedH;
  chamferPrism(pedBotY, pedTopY, pedHalfX, pedHalfZ, pedFlatX, pedFlatZ,
    pedHalfX, pedHalfZ, pedFlatX, pedFlatZ, darkSteel, false, true);

  // Compact strut mounting brackets at the exact M_VictoryLift/M_Guard01 anchor nodes (±0.941 m, y = -0.9018 m)
  // Leaves the M_board3M illuminated arrow faces cleanly unobstructed across the full pedestal height.
  if (pedH >= 1.2) {
    const brY = Math.max(pedBotY + 0.12, D.strutAnchorY);
    const brD = Math.max(0.05, (D.strutCollarHalf - D.pedestalHalf) * sXZ * 1.4);
    const brW = 0.22 * sXZ, brH = 0.20 * Math.min(1, pedH / 2.0);
    for (const side of [-1, 1]) for (const dir of [-1, 1]) {
      box(dir * D.strutAnchorOffset * sx, brY, side * (pedHalfZ + brD * 0.45), brW, brH, brD, silverRim);
      box(side * (pedHalfX + brD * 0.45), brY, dir * D.strutAnchorOffset * sz, brD, brH, brW, silverRim);
    }
  } else {
    box(0, pedTopY - 0.04, 0, (pedHalfX + 0.01) * 2, 0.03, (pedHalfZ + 0.01) * 2, silverRim);
    box(0, pedBotY + 0.03, 0, (pedHalfX + 0.01) * 2, 0.03, (pedHalfZ + 0.01) * 2, silverRim);
  }

  // Bottom metallic base foot collar
  const footH = Math.min(0.14, pedH * 0.10);
  chamferPrism(pedBotY, pedBotY + footH, pedHalfX * 1.015, pedHalfZ * 1.015, pedFlatX * 1.015, pedFlatZ * 1.015,
    pedHalfX * 1.015, pedHalfZ * 1.015, pedFlatX * 1.015, pedFlatZ * 1.015, silverRim, true, false);

  // === 4. 8 Diagonal Underside Support Struts (M_Guard01: 2 per face at ±0.941 m, y = -0.9018 m) ===
  const strutBotY = Math.max(pedBotY + 0.05, D.strutAnchorY * Math.min(1, pedH / 1.1));
  const strutTopY = rimBotY + 0.02;
  const strutR = 0.045 * sXZ;
  const offX = D.strutAnchorOffset * sx;
  const offZ = D.strutAnchorOffset * sz;
  const ancX = D.strutAnchorHalf * sx;
  const ancZ = D.strutAnchorHalf * sz;
  const topReachX = (halfWidth - rimThickX * 0.6) ;
  const topReachZ = (halfLength - rimThickZ * 0.6);
  for (const side of [-1, 1]) {
    for (const dir of [-1, 1]) {
      // ±Z faces
      bar([dir * offX, strutBotY, side * ancZ], [dir * offX, strutTopY, side * topReachZ], strutR, darkSteel, 4);
      // ±X faces
      bar([side * ancX, strutBotY, dir * offZ], [side * topReachX, strutTopY, dir * offZ], strutR, darkSteel, 4);
    }
  }

  // === 5. Illuminated Side Panels & Segmented Bright-White Upward Arrows (M_board3M) ===
  const panelTopY = Math.max(pedBotY + 0.12, D.boardTopY * Math.min(1, pedH / 1.5));
  const panelBotY = Math.max(pedBotY + footH + 0.06, pedH >= 2.5 ? D.boardBottomY : pedBotY + footH + 0.08);
  const pxW = D.pedestalFlatHalf * sx * 0.94;
  const pzW = D.pedestalFlatHalf * sz * 0.94;
  const pOff = 0.008;
  quad([-pxW, panelBotY, pedHalfZ + pOff], [pxW, panelBotY, pedHalfZ + pOff], [pxW, panelTopY, pedHalfZ + pOff], [-pxW, panelTopY, pedHalfZ + pOff], pedPanel);
  quad([pxW, panelBotY, -(pedHalfZ + pOff)], [-pxW, panelBotY, -(pedHalfZ + pOff)], [-pxW, panelTopY, -(pedHalfZ + pOff)], [pxW, panelTopY, -(pedHalfZ + pOff)], pedPanel);
  quad([pedHalfX + pOff, panelBotY, pzW], [pedHalfX + pOff, panelBotY, -pzW], [pedHalfX + pOff, panelTopY, -pzW], [pedHalfX + pOff, panelTopY, pzW], pedPanel);
  quad([-(pedHalfX + pOff), panelBotY, -pzW], [-(pedHalfX + pOff), panelBotY, pzW], [-(pedHalfX + pOff), panelTopY, pzW], [-(pedHalfX + pOff), panelTopY, -pzW], pedPanel);

  // Bright-white segmented upward arrows on all 4 pedestal faces (scaled cleanly to panel height)
  const panelH = Math.max(0.16, panelTopY - panelBotY);
  const rows = pedH >= 1.8 ? 2 : 1;
  const cols = 3;
  const aOff = 0.016;
  const headHW = Math.min(0.135 * sXZ, pxW * 0.14);
  const stemHW = headHW * 0.44;
  for (let r = 0; r < rows; r++) {
    const cy = panelBotY + panelH * ((r + 0.5) / rows);
    const arrowH = Math.min(panelH / rows * 0.72, 0.78);
    const headTop = cy + arrowH * 0.46, headBase = cy + arrowH * 0.04;
    const seg1Top = cy - arrowH * 0.04, seg1Bot = cy - arrowH * 0.22;
    const seg2Top = cy - arrowH * 0.29, seg2Bot = cy - arrowH * 0.45;
    for (let i = 0; i < cols; i++) {
      const tx = (i - (cols - 1) * 0.5) * (pxW * 0.44);
      const pzP = pedHalfZ + aOff, pzN = -(pedHalfZ + aOff);
      tri([tx - headHW, headBase, pzP], [tx + headHW, headBase, pzP], [tx, headTop, pzP], arrowWhite);
      quad([tx - stemHW, seg1Bot, pzP], [tx + stemHW, seg1Bot, pzP], [tx + stemHW, seg1Top, pzP], [tx - stemHW, seg1Top, pzP], arrowWhite);
      quad([tx - stemHW, seg2Bot, pzP], [tx + stemHW, seg2Bot, pzP], [tx + stemHW, seg2Top, pzP], [tx - stemHW, seg2Top, pzP], arrowWhite);

      tri([tx + headHW, headBase, pzN], [tx - headHW, headBase, pzN], [tx, headTop, pzN], arrowWhite);
      quad([tx + stemHW, seg1Bot, pzN], [tx - stemHW, seg1Bot, pzN], [tx - stemHW, seg1Top, pzN], [tx + stemHW, seg1Top, pzN], arrowWhite);
      quad([tx + stemHW, seg2Bot, pzN], [tx - stemHW, seg2Bot, pzN], [tx - stemHW, seg2Top, pzN], [tx + stemHW, seg2Top, pzN], arrowWhite);

      const tz = (i - (cols - 1) * 0.5) * (pzW * 0.44);
      const pxP = pedHalfX + aOff, pxN = -(pedHalfX + aOff);
      tri([pxP, headBase, tz + headHW], [pxP, headBase, tz - headHW], [pxP, headTop, tz], arrowWhite);
      quad([pxP, seg1Bot, tz + stemHW], [pxP, seg1Bot, tz - stemHW], [pxP, seg1Top, tz - stemHW], [pxP, seg1Top, tz + stemHW], arrowWhite);
      quad([pxP, seg2Bot, tz + stemHW], [pxP, seg2Bot, tz - stemHW], [pxP, seg2Top, tz - stemHW], [pxP, seg2Top, tz + stemHW], arrowWhite);

      tri([pxN, headBase, tz - headHW], [pxN, headBase, tz + headHW], [pxN, headTop, tz], arrowWhite);
      quad([pxN, seg1Bot, tz - stemHW], [pxN, seg1Bot, tz + stemHW], [pxN, seg1Top, tz + stemHW], [pxN, seg1Top, tz - stemHW], arrowWhite);
      quad([pxN, seg2Bot, tz - stemHW], [pxN, seg2Bot, tz + stemHW], [pxN, seg2Top, tz + stemHW], [pxN, seg2Top, tz - stemHW], arrowWhite);
    }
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
