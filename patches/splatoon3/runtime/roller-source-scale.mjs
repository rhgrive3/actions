// Dimensions measured from the Roll material in KiTrix's pinned BFRES export,
// not derived from PaintParam. See reference/roller-source-scale-2026-10-19.json.
// The procedural shell keeps its authored proportions; this is not a native mesh.
// Player-relative model normalization is independent of gameplay distances.
// Mesh export coordinates are not gameplay distance coordinates. Normalize
// the source player's measured body/face height to this character's 1.36m
// standing height before applying weapon dimensions.
export const ROLLER_SOURCE_PLAYER_HEIGHT = 1.72259927;
export const ROLLER_CHARACTER_HEIGHT = 1.36;
export const ROLLER_MODEL_WORLD_SCALE = ROLLER_CHARACTER_HEIGHT / ROLLER_SOURCE_PLAYER_HEIGHT;
export const ROLLER_SOURCE_DRUM_WIDTH = Object.freeze({
  roller: 2.5712,
  's3-roller-compact': 2.5664,
  's3-roller-heavy': 2.5816,
  's3-roller-hunter': 2.6044,
  's3-roller-wide': 3.256,
});

export function rollerSourceModelScale(id, def) {
  const width = ROLLER_SOURCE_DRUM_WIDTH[id];
  if (!width || !def.drum) return 1;
  if (!def.drum.boundingBox) def.drum.computeBoundingBox();
  const box = def.drum.boundingBox, current = box.max.x - box.min.x;
  if (!(current > 0)) throw Error('Invalid roller drum geometry: ' + id);
  return width * ROLLER_MODEL_WORLD_SCALE / current;
}

// Largest radius of the same Roll geometry about its own X axis (mesh
// coordinates). Matching the width alone left the authored shells 3-12% thicker
// than the source, and their end rims 7-17% (see reference/roller-source-radius-2026-12-23.json).
export const ROLLER_SOURCE_DRUM_RADIUS = Object.freeze({
  roller: 0.2539,
  's3-roller-compact': 0.2466,
  's3-roller-heavy': 0.2409,
  's3-roller-hunter': 0.2568,
  's3-roller-wide': 0.2316,
});
// No source end cap or rim is wider than its drum. A rim stays readable as a
// thin lip: the drum body sits this fraction inside the source radius.
const RIM_LIP = 0.015;

function radialMax(geometry) {
  const p = geometry.getAttribute('position');
  let max = 0;
  for (let i = 0; i < p.count; i++) max = Math.max(max, Math.hypot(p.getY(i), p.getZ(i)));
  return max;
}
function radialMap(geometry, map) {
  const g = geometry.clone(), p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), z = p.getZ(i), r = Math.hypot(y, z);
    if (r > 0) { const k = map(r) / r; p.setY(i, y * k); p.setZ(i, z * k); }
  }
  p.needsUpdate = true; g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

/** After the width calibration: bring the drum and its spinning caps to the
 *  source radius about the axle. Width, frame, axle, muzzle and grips stay. */
export function fitRollerSourceRadius(id, def) {
  const source = ROLLER_SOURCE_DRUM_RADIUS[id];
  if (!source || !def.drum) return def;
  const target = source * ROLLER_MODEL_WORLD_SCALE, drum = radialMax(def.drum);
  const caps = def.drumCaps ? radialMax(def.drumCaps) : 0;
  if (!(drum > 0)) throw Error('Invalid roller drum geometry: ' + id);
  const rim = caps > drum, body = rim ? target * (1 - RIM_LIP) : target, k = body / drum;
  def.drum = radialMap(def.drum, r => r * k);
  if (def.drumCaps) def.drumCaps = radialMap(def.drumCaps,
    r => r <= drum ? r * k : body + (r - drum) / (caps - drum) * (target - body));
  if (def.drumR) def.drumR *= k;
  return def;
}
