// Static presentation only: the existing deck, paint face, route and colliders
// remain owned by RankedWorld. No actor, rule state or per-frame allocation.
// Silhouette reference: Splatoon 3 Tower Control vehicle (chassis, corner guards,
// hazard stripe band, undercarriage rail truck, grounded bolted mast, open crown).
export function createTowerModel(THREE, halfWidth, halfLength) {
  const positions = [], normals = [], colors = [];
  const dark = new THREE.Color(0x23282a);
  const chassis = new THREE.Color(0x31373a);
  const column = new THREE.Color(0x4c5446);
  const rim = new THREE.Color(0x5c6669);
  const steel = new THREE.Color(0x788286);
  const white = new THREE.Color(0xe6ede8);
  const yellow = new THREE.Color(0xf2c511);
  const black = new THREE.Color(0x191b1d);
  const beacon = new THREE.Color(0xffd645);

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
  function bar(a, b, radius, tint) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const direction = end.clone().sub(start);
    const len = direction.length();
    if (!(len > 1e-6)) return;
    const g = new THREE.CylinderGeometry(radius, radius, len, 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
    g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    append(g, tint);
  }

  // Scale mast slightly on compact native towers (halfWidth < 1.1) so the deck
  // remains walkable while preserving the exact pole footprint bound (<= 0.28).
  const s = Math.max(0.7, Math.min(1, Math.min(halfWidth, halfLength) / 1.1));

  // === 1. Grounded Splatoon 3 Central Mast ===
  // Base flange sits flush on y = 0.002 (no floating gap above deck y = 0, no coplanar y = 0 face).
  const baseW = 0.54 * s;
  box(0, 0.022, 0, baseW, 0.04, baseW, dark);
  // Lower white bolted collar: y = 0.042 .. 0.202
  const collarW = 0.48 * s;
  box(0, 0.122, 0, collarW, 0.16, collarW, white);
  // Main square olive-steel mast: y = 0.202 .. 1.562
  const mastW = 0.36 * s;
  box(0, 0.882, 0, mastW, 1.36, mastW, column);
  // Two horizontal reinforcement bands around the mast (offset +0.015 outside mastW)
  const bandW = mastW + 0.03;
  box(0, 0.62, 0, bandW, 0.055, bandW, dark);
  box(0, 1.14, 0, bandW, 0.055, bandW, dark);
  // Four vertical structural corner ribs along the mast (non-coplanar with mast faces)
  const ribOff = mastW / 2 - 0.012;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    box(sx * ribOff, 0.882, sz * ribOff, 0.045 * s, 1.34, 0.045 * s, steel);
  }
  // Upper white bolted collar: y = 1.562 .. 1.722
  box(0, 1.642, 0, collarW, 0.16, collarW, white);
  // Recessed dark bolts proud of the white collar faces by 0.006 (zero Z-fighting)
  const boltPos = collarW / 2 + 0.005;
  const boltSpan = 0.125 * s;
  const boltSz = 0.052 * s;
  for (const y of [0.122, 1.642]) for (const side of [-1, 1]) {
    box(side * boltSpan, y, boltPos, boltSz, boltSz, 0.01, dark);
    box(side * boltSpan, y, -boltPos, boltSz, boltSz, 0.01, dark);
    box(boltPos, y, side * boltSpan, 0.01, boltSz, boltSz, dark);
    box(-boltPos, y, side * boltSpan, 0.01, boltSz, boltSz, dark);
  }
  // Open 4-strut pyramidal crown + mid horizontal brace ring + beacon cap
  const crownBase = 0.195 * s;
  const crownTop = 0.055 * s;
  const crownMid = (crownBase + crownTop) / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    bar([sx * crownBase, 1.722, sz * crownBase], [sx * crownTop, 1.94, sz * crownTop], 0.024 * s, dark);
  }
  // Horizontal brace bars midway up the open crown
  bar([-crownMid, 1.83, -crownMid], [crownMid, 1.83, -crownMid], 0.014 * s, steel);
  bar([-crownMid, 1.83, crownMid], [crownMid, 1.83, crownMid], 0.014 * s, steel);
  bar([-crownMid, 1.83, -crownMid], [-crownMid, 1.83, crownMid], 0.014 * s, steel);
  bar([crownMid, 1.83, -crownMid], [crownMid, 1.83, crownMid], 0.014 * s, steel);
  // Top crown cap & yellow beacon ring (y = 1.94 .. 1.998)
  box(0, 1.955, 0, 0.16 * s, 0.03, 0.16 * s, dark);
  box(0, 1.984, 0, 0.12 * s, 0.028, 0.12 * s, beacon);

  // === 2. Continuous Corner Bumpers (Full Height, Zero Z-Fighting) ===
  // Span continuously from y = -0.370 to y = +0.004 with no gap and no coplanar overlap
  // with the inset deck (-0.04) or perimeter rim bars (which stop short of corners).
  const cornerW = Math.min(0.22, halfWidth * 0.22);
  const cornerL = Math.min(0.22, halfLength * 0.22);
  const cornerMargin = 0.006; // leave room for outer rubber bumper pad at exact halfWidth
  const cxOff = halfWidth - cornerMargin - cornerW / 2;
  const czOff = halfLength - cornerMargin - cornerL / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    // White corner guard column: y = -0.370 .. +0.004 (height 0.374, center -0.183)
    box(sx * cxOff, -0.183, sz * czOff, cornerW, 0.374, cornerL, white);
    // Outer dark rubber bumper strips on the two exterior faces of each corner (y = -0.09 .. -0.02)
    box(sx * (halfWidth - 0.003), -0.055, sz * czOff, 0.006, 0.07, cornerL * 0.72, dark);
    box(sx * cxOff, -0.055, sz * (halfLength - 0.003), cornerW * 0.72, 0.07, 0.006, dark);
  }

  // === 3. Non-Overlapping Perimeter Trim Rails (Between Corner Guards Only) ===
  const rimGap = 0.004;
  const spanX = Math.max(0.1, (halfWidth - cornerMargin - cornerW - rimGap) * 2);
  const spanZ = Math.max(0.1, (halfLength - cornerMargin - cornerL - rimGap) * 2);
  const rimThick = 0.075;
  // Upper metal edge trim: y = -0.095 .. +0.003 (center -0.046, height 0.098), outer face at half - 0.004
  for (const side of [-1, 1]) {
    box(0, -0.046, side * (halfLength - 0.004 - rimThick / 2), spanX, 0.098, rimThick, rim);
    box(side * (halfWidth - 0.004 - rimThick / 2), -0.046, 0, rimThick, 0.098, spanZ, rim);
  }

  // === 4. Solid Boxy Chassis Hull & Hazard Stripe Band ===
  // Recessed steel hull beneath the trim: y = -0.362 .. -0.096 (height 0.266, center -0.229)
  // Inset by 0.042 from outer footprint so corner guards and hazard stripes never coplanar-collide.
  const hullW = Math.max(0.2, halfWidth * 2 - 0.084);
  const hullL = Math.max(0.2, halfLength * 2 - 0.084);
  box(0, -0.229, 0, hullW, 0.266, hullL, chassis);
  // Recessed mid-hull molding band: y = -0.155 .. -0.105 (between corners, proud of hull by 0.016)
  for (const side of [-1, 1]) {
    box(0, -0.130, side * (hullL / 2 + 0.008), spanX, 0.048, 0.016, dark);
    box(side * (hullW / 2 + 0.008), -0.130, 0, 0.016, 0.048, spanZ, dark);
  }
  // Yellow/black hazard stripe band on all 4 sides between corner guards (y = -0.312 .. -0.188)
  const stripesX = Math.max(4, Math.min(7, Math.round(spanX / 0.32)));
  const stripeW = spanX / stripesX;
  for (let i = 0; i < stripesX; i++) {
    const t = -spanX / 2 + (i + 0.5) * stripeW;
    const tint = i % 2 ? black : yellow;
    box(t, -0.250, hullL / 2 + 0.009, stripeW - 0.002, 0.122, 0.018, tint);
    box(t, -0.250, -hullL / 2 - 0.009, stripeW - 0.002, 0.122, 0.018, tint);
  }
  const stripesZ = Math.max(4, Math.min(7, Math.round(spanZ / 0.32)));
  const stripeL = spanZ / stripesZ;
  for (let i = 0; i < stripesZ; i++) {
    const t = -spanZ / 2 + (i + 0.5) * stripeL;
    const tint = i % 2 ? black : yellow;
    box(hullW / 2 + 0.009, -0.250, t, 0.018, 0.122, stripeL - 0.002, tint);
    box(-hullW / 2 - 0.009, -0.250, t, 0.018, 0.122, stripeL - 0.002, tint);
  }

  // === 5. Undercarriage Rail Bogie / Clamps ===
  // Sits at y = -0.370 .. -0.338 under the chassis center where the route rail passes through.
  const bogieL = hullL * 0.78;
  box(0, -0.352, 0, 0.56 * s, 0.028, bogieL, dark);
  for (const sx of [-1, 1]) {
    box(sx * 0.18 * s, -0.360, 0, 0.08 * s, 0.020, bogieL * 0.92, steel);
  }

  // Index identical position/normal/color tuples: a single static draw, with
  // no textures, cloned materials, transparent overlays or retained builders.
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
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.58 }));
  mesh.name = 'tower-pole';
  return mesh;
}
