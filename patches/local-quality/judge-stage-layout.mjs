// Plain numbers of the judgement scene, separate from the page so tests can read them.
export function turfJudging(match) {
  return !!match && match.state === 'judge' && !match.attract && !match.bossMode && (match.mode == null || match.mode === 'turf');
}

// Tank fill, own team first. Both official pictures show the two inks meeting: 49.0 % / 42.4 % meets at about
// 53 % of the tank and 52.7 % / 45.2 % at about 53 %, i.e. each team's part of the painted area. The numbers
// stay the measured share of the whole stage.
export function judgeShares(percents, localTeam) {
  const own = Math.max(0, percents[localTeam] || 0), other = Math.max(0, percents[1 - localTeam] || 0), sum = own + other;
  return sum > 0 ? [own / sum, other / sum] : [.5, .5];
}

// Corners [x, z, …] of every floor that counts for the score: what the picture has to show.
export function turfFootprint(level) {
  const b = level.bounds, out = [];
  for (const f of level.faces || []) {
    if (!f.turf || !(f.su > 0) || !(f.sv > 0) || !f.origin || !f.u || !f.v) continue;
    for (const s of [0, f.su]) for (const t of [0, f.sv]) {
      const x = f.origin.x + f.u.x * s + f.v.x * t, z = f.origin.z + f.u.z * s + f.v.z * t;
      out.push(Math.min(b.maxX, Math.max(b.minX, x)), Math.min(b.maxZ, Math.max(b.minZ, z)));
    }
  }
  return out.length ? out : [b.minX, b.minZ, b.minX, b.maxZ, b.maxX, b.minZ, b.maxX, b.maxZ];
}

// Camera above the stage: own base on the left, the line between the bases level, the floor above the tank.
// Stages are built along an axis with the bases a little off it, so a small angle is not followed.
export function judgePose(points, ownPad, otherPad, aspect, fov) {
  const angle = Math.atan2((otherPad?.z ?? 1) - (ownPad?.z ?? 0), (otherPad?.x ?? 0) - (ownPad?.x ?? 0));
  const axis = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2), a = Math.abs(angle - axis) < Math.PI / 12 ? axis : angle;
  const rx = Math.cos(a), rz = Math.sin(a);                              // screen right; screen up is (rz, -rx)
  let l = Infinity, r = -Infinity, d = Infinity, u = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    const h = points[i] * rx + points[i + 1] * rz, v = points[i] * rz - points[i + 1] * rx;
    if (h < l) l = h; if (h > r) r = h; if (v < d) d = v; if (v > u) u = v;
  }
  const fill = aspect < 1 ? { w: .96, h: .5, y: .42 } : { w: .84, h: .765, y: .395 };
  const view = Math.max((u - d) / fill.h, (r - l) / (fill.w * aspect));  // metres from the top to the bottom edge
  const h = (l + r) / 2, v = (d + u) / 2 - (.5 - fill.y) * view;          // the camera sits lower than the stage's middle
  return { right: { x: rx, z: rz }, x: h * rx + v * rz, z: h * rz - v * rx, height: view / (2 * Math.tan(fov * Math.PI / 360)), view };
}
