// Playable architecture added after the frozen MAP3 blockout. These records
// describe real Level geometry, not a background skirt. Every route and wall
// is rotated for the other team; the original source remains independently
// auditable. See docs/stage-redesign/map3/built-space-review.md.
import { OCT, ARC, OCTRAMP } from '../mapkit.js';

const floor = (id, rect, y, role, bottom = -4) => ({ id: `A_${id}`, rect, y, bottom: bottom === 'slab' ? +(y - .6).toFixed(2) : bottom, material: 'solid', role });
const ramp = (id, rect, axis, y0, y1, role, solid = false) => ({ id: `A_${id}`, rect, axis, y0, y1, thickness: .6, role,
  ...(solid === true ? { solid } : typeof solid === 'number' ? { support: solid } : {}) });
const wall = (id, rect, y0, y1, role, style = 'facade') => ({ id: `A_${id}`, rect, y0, y1, paint: true, role, style });
const route = (id, points, role) => ({ id: `A_${id}`, team: 'A', points, role });
const rotateRect = r => [-r[1], -r[0], -r[3], -r[2]];
const rotatePoint = p => [-p[0], p[1], -p[2]];

// Rounded walls (v2). `shape` is emitted through the shared mapkit OCT/ARC
// builders, so collision, ink and the rendered faces are the same oriented
// boxes. `rect` stays the exact plan bounds of those boxes: half-turn parity,
// minimap/obstacle queries and art containment keep working on it.
export function map3ShapeBlocks(shape, y0, y1, o = {}) {
  if (shape.kind === 'octagon') return OCT(shape.center[0], shape.center[1], shape.radius, y0, y1, o);
  if (shape.kind === 'arc') return ARC(shape.center[0], shape.center[1], shape.r, shape.t, y0, y1, shape.a0, shape.a1, shape.n, o);
  // A thin ramp onto an octagon's diagonal face (mapkit OCTRAMP). Its top runs
  // from yLow at the far end to the octagon's 45-degree corner slab (yTop - .1).
  if (shape.kind === 'octramp') {
    const [cx, cz] = shape.center, [sx, sz] = shape.dir;
    const run = shape.run, rise = shape.yTop - .1 - shape.yLow;
    // Level.R measures thickness normal to the slope; keep a vertical .6 slab.
    return [OCTRAMP(cx, cz, shape.radius, shape.yLow, shape.yTop, sx, sz, run, shape.width,
      { ...o, thin: true, thickness: .6 * run / Math.hypot(run, rise) })];
  }
  throw new Error(`Unknown MAP3 wall shape ${shape.kind}`);
}
// A thin ramp laid on a deck that has a street beneath it cannot be a filled
// wedge (the tilted box would reach through the deck). `support` stacks 1-WU
// boxes from that deck level up to the ramp underside instead, so the side
// shows the ramp slab over solid steps rather than an open slit.
export function map3RampSupportBoxes(ramp) {
  if (ramp.support == null) return [];
  const [x0, x1, z0, z1] = ramp.rect, alongX = ramp.axis === 'x';
  const run = alongX ? x1 - x0 : z1 - z0, rise = ramp.y1 - ramp.y0, out = [];
  for (let s = 0; s < run - 1e-9; s += 1) {
    const e = Math.min(run, s + 1);
    // Underside is .6 below the top; take its lower end over this segment.
    const top = +(Math.min(ramp.y0 + rise * s / run, ramp.y0 + rise * e / run) - .6).toFixed(6);
    if (top <= ramp.support + .01) continue;
    const a = (alongX ? x0 : z0) + s, b = (alongX ? x0 : z0) + e;
    out.push(alongX ? [a, b, ramp.support, top, z0, z1] : [x0, x1, ramp.support, top, a, b]);
  }
  return out;
}
export const map3RecordBlockCount = record => record.shape ? map3ShapeBlocks(record.shape, 0, 1).length
  : 1 + map3RampSupportBoxes(record).length;
// Plan corners of an R ramp: its low and high edges, width across the run.
function rampCorners(r) {
  const dx = r.high[0] - r.low[0], dz = r.high[2] - r.low[2], len = Math.hypot(dx, dz);
  const px = -dz / len * r.width / 2, pz = dx / len * r.width / 2;
  return [r.low, r.high].flatMap(e => [[e[0] + px, e[2] + pz], [e[0] - px, e[2] - pz]]);
}
const round6 = n => Math.round(n * 1e6) / 1e6 + 0;
function shapeRect(shape) {
  const rect = [Infinity, -Infinity, Infinity, -Infinity];
  for (const b of map3ShapeBlocks(shape, 0, 1)) {
    const corners = b.kind === 'box' ? [[b.min[0], b.min[2]], [b.max[0], b.max[2]]] : b.kind === 'ramp' ? rampCorners(b) : [-1, 1].flatMap(sx => [-1, 1].map(sz => {
      const a = b.rotY * Math.PI / 180, lx = sx * b.size[0] / 2, lz = sz * b.size[2] / 2;
      // Level's obox: local x/z turned by rotY about +Y
      return [b.center[0] + lx * Math.cos(a) + lz * Math.sin(a), b.center[2] - lx * Math.sin(a) + lz * Math.cos(a)];
    }));
    for (const [x, z] of corners) {
      rect[0] = Math.min(rect[0], x); rect[1] = Math.max(rect[1], x); rect[2] = Math.min(rect[2], z); rect[3] = Math.max(rect[3], z);
    }
  }
  return rect.map(round6);
}
const roundWall = (id, shape, y0, y1, role) => ({ id: `A_${id}`, rect: shapeRect(shape), y0, y1, paint: true, role, style: 'round', shape });
const rotateShape = s => ({ ...s, center: [-s.center[0] + 0, -s.center[1] + 0],
  ...(s.kind === 'arc' ? { a0: s.a0 + 180, a1: s.a1 + 180 } : {}),
  ...(s.kind === 'octramp' ? { dir: [-s.dir[0] + 0, -s.dir[1] + 0] } : {}) });
function paired(records, kind) {
  return records.concat(records.map(record => ({ ...record,
    id: record.id.replace(/^A_/, 'B_'),
    ...(record.rect ? { rect: rotateRect(record.rect) } : {}),
    ...(record.shape ? { shape: rotateShape(record.shape) } : {}),
    ...(record.sourceSupport ? { sourceSupport: record.sourceSupport.replace(/^A_/, 'B_') } : {}),
    ...(kind === 'ramps' ? { y0: record.y1, y1: record.y0 } : {}),
    ...(record.points ? { team: 'B', points: record.points.map(rotatePoint) } : {}),
  })));
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
}
function architecture(id, spec) {
  return freeze({ id, version: 1,
    floors: paired(spec.floors, 'floors'), ramps: paired(spec.ramps, 'ramps'),
    // `centre` walls stand on the half-turn centre itself and are their own
    // rotation, so they are emitted once rather than paired.
    walls: [...(spec.centre || []), ...paired(spec.walls, 'walls')], routes: paired(spec.routes, 'routes'),
    sightlines: spec.sightlines,
    // Frozen source obstacles the owner asked to take out of play (both teams).
    removedObstacles: Object.freeze([...new Set((spec.removeObstacles || []).flatMap(id => [id, id.replace(/^A_/, 'B_')]))]),
    // Restrict the retained inner deck without changing its authored tag:
    // ranked route support and floor finishes still use that identity.
    ...(spec.floorRectOverrides ? { floorRectOverrides: freeze(Object.fromEntries(Object.entries(spec.floorRectOverrides).flatMap(([id, rect]) =>
      [[id, rect], [id.replace(/^A_/, 'B_'), rotateRect(rect).map(n => n + 0)]]))) } : {}),
    // Frozen floors the owner asked to rebuild: neither built nor dressed. The
    // source record is untouched and stays the audit reference.
    removedFloors: Object.freeze([...new Set((spec.removeFloors || []).flatMap(id => [id, id.replace(/^A_/, 'B_')]))]),
    // Objective placements that had to follow the rebuilt terrain. Zones are
    // never overridden; every other key replaces the frozen rule record.
    ruleOverrides: freeze({ ...(spec.rules || {}) }),
    // Frozen nominal routes whose tail had to follow the rebuilt terrain; the
    // A record is given and the B record is its half turn, like every record.
    routeOverrides: freeze(Object.fromEntries(Object.entries(spec.routeOverrides || {}).flatMap(([id, points]) =>
      [[id, points], [id.replace(/^A_/, 'B_'), points.map(p => rotatePoint(p).map(n => n + 0))]]))),
  });
}

// Infill slabs sit between full-depth neighbours and thin ramps: only their
// top and a 0.6-WU lip are ever visible, so they do not carry buried side
// faces down to y=-4 into the paint atlas.
const SLAB = 'slab';
const tidewater = architecture('tidewater', {
  // Owner request (2026-12-10): no wall directly in front of the spawn. The
  // launch court opens straight onto its descent, as Splatoon 3 spawns do.
  removeObstacles: ['A_spawn_front_screen'],
  floors: [
    floor('market_rear_west', [-18, -7, -64, -56], 3.6, 'rear market arcade joins west landing to arrival court'),
    floor('market_rear_east', [7, 18, -64, -56], 3.6, 'solid arrival shoulder beside the central descent'),
    floor('west_courtyard', [-18, -10, -46, -34], 1.2, 'lower courtyard joins the terrace return to civic court'),
    floor('east_forecourt_inner', [2, 12, -46, -38], 1.2, 'paved court beside a sheltered new descent'),
    floor('east_forecourt_outer', [18, 22, -46, -38], 1.2, 'quay connects the civic and eastern streets'),
    floor('east_forecourt_merge', [2, 18, -38, -34], 1.2, 'broad merge beyond the wall, not an isolated island'),
    floor('east_forecourt_to_cross', [10, 18, -34, -32], 1.2, 'continuous connection into the existing cross street'),
    floor('inner_street_west', [-16, -14, -20, -8], 0, 'market wall footing beside the new lower descent'),
    floor('inner_street_east', [-8, 0, -20, -8], 0, 'low inner street beside the main approach'),
    floor('inner_street_landing', [-14, -8, -14, -8], 0, 'lower market landing reconnects to the central basin'),
    floor('market_ground_arcade', [-36, -28, -18, -6], 0, 'walkable floor under the market hall, around real support walls'),
    // v2 (2026-12): the remaining enclosed water slots between walkways were
    // lethal cracks, not channels; the Splatoon 3 market/alley maps reviewed
    // for this pass keep their interior as continuous ground.
    floor('east_turn_shelf', [18, 24, -20, -18], 1.2, 'closes the crack between the east turn and the belvedere descent', SLAB),
    floor('court_arm_shelf', [10, 18, -24, -18], 1.2, 'cross street extends over the former pit; no direct drop to the arm', SLAB),
    floor('civic_slot_infill', [18, 22, -64, -54], 2.4, 'east civic courtyard reaches the arrival shoulder; one jumpable step', SLAB),
    floor('civic_cross_infill', [18, 22, -48, -46], 2.4, 'closes the gap between the civic cross ramp and the east forecourt', SLAB),
    floor('low_turn_corner', [-16, -14, -24, -20], 0, 'low turn meets the inner market street instead of a water corner', SLAB),
    // v3 terraces: a 2.4 rise (squid climb or ramp) beside the tower lane (x -6.5..-1.5 at z < -23.5,
    // z -28.5..-23.5) and outside its sweep, each with a solid ramp.
    floor('court_east_terrace', [-1.2, 9, -36.4, -29.6], 3.6, 'raised court terrace east of the tower lane: the main descent no longer runs straight on', 1.2),
    floor('court_west_terrace', [-14, -7, -34, -29.6], 3.6, 'raised court terrace west of the tower lane', 1.2),
    floor('basin_dais', [6.5, 10.4, -4.2, -1.6], 1.2, 'dais beside the zone: dais 1.2, crates 2.4 and 3.6 form jumpable steps', 0),
  ],
  ramps: [
    ramp('east_court_descent', [12, 18, -46, -38], 'z', 3.6, 1.2, 'six-wide alternative from arrival to the eastern civic court'),
    ramp('inner_market_descent', [-14, -8, -20, -14], 'z', 1.2, 0, 'six-wide return between civic court and low central street'),
    ramp('court_east_terrace_ramp', [9, 17, -35.3, -30.4], 'x', 3.6, 1.2, 'east court terrace climbs from the cross street', true),
    ramp('basin_dais_ramp', [6.5, 10.4, -1.6, 1.4], 'z', 1.2, 0, 'slope down from the dais towards the centre line', true),
    ramp('court_west_terrace_ramp', [-13, -9, -42, -34], 'z', 1.2, 3.6, 'west court terrace climbs from the courtyard foot', true),
  ],
  walls: [
    wall('arrival_arcade_wall', [-16.8, -8.2, -63.8, -62.4], 3.6, 7.3, 'long shop back wall beside the rear circulation loop'),
    wall('west_terrace_facade', [-37.5, -36.1, -48, -34], 2.4, 6.7, 'continuous terrace street facade with open ends'),
    wall('west_courtyard_facade', [-17.8, -16.5, -44, -38], 1.2, 6.4, 'tall building edge separates upper terrace and lower court'),
    wall('east_forecourt_screen', [3.4, 10.4, -44, -42.6], 1.2, 4.6, 'protects the new court without closing either side'),
    wall('inner_market_party_wall', [-16, -14.8, -17, -8], 0, 4.2, 'solid market sidewall makes the low lane read as a street'),
    wall('market_outer_foundation', [-36, -34.4, -18, -6], 0, 4.2, 'continuous real outer support below the raised market hall'),
    wall('market_arcade_partition', [-30.8, -29.6, -18, -8], 0, 4.2, 'divides the covered arcade; both ends remain accessible'),
    wall('bridge_street_wall_rear', [-16, -12, -6, -4.2], 0, 4.2, 'full-height bridge wall beside the existing lower passage'),
    wall('bridge_street_wall_front', [-16, -12, -1.8, 0], 0, 4.2, 'paired bridge wall leaves a 2.4-wide, 4.2-high opening'),
    // v2: spawn-to-spawn walking ran almost straight down x=0..2 (shortest
    // path only 1.04x the spawn distance). Two walls outside the tower sweep
    // turn the centre line into the same zigzag as the tower: west of the
    // main-descent landing, then east to the central descent.
    // v3: Splatoon 3 cover is mostly height difference - raised terraces,
    // ledges with a low parapet, a box at a platform edge - not slabs stood on
    // flat ground. The court therefore steps up beside the tower lane instead.
    // A wood crate on the east terrace's front edge: head cover from the court.
    wall('court_axis_screen', [-0.4, 2.6, -30.8, -29.6], 3.6, 4.8, 'wood crate at the front edge of the east court terrace', 'crate'),
    wall('court_axis_step', [5.4, 7.4, -30.4, -29.6], 3.6, 4.2, 'knee-high crate: shoot over it from the terrace', 'pcrate'),
    // Plastic crate pile at the front edge of the west terrace (1.8 tall).
    wall('court_west_screen', [-12.4, -10.2, -30.8, -29.6], 3.6, 5.4, 'plastic crate pile on the west terrace edge: the inner market lane no longer lines up with the main descent', 'pcrate'),
    wall('court_west_low', [-10.2, -8.6, -30.5, -29.6], 3.6, 4.8, 'lower plastic crates beside the pile: jump-up step', 'pcrate'),
    // Curved chest-high parapet on the existing court ledge; from the street
    // below it reads as one curved retaining wall with the ledge.
    roundWall('court_edge_screen', { kind: 'arc', center: [-3.4, -27], r: 6.6, t: .7, a0: 50, a1: 130, n: 4 }, 1.2, 2.4,
      'curved parapet on the court ledge: no straight drop from the court to the inner street'),
    // A crate on the low dais that joins the round planter.
    wall('basin_lane_screen', [8.4, 10.2, -4.2, -2.6], 1.2, 3.6, 'two-crate stack on the basin dais: the lane from our central descent no longer lines up with their inner market descent', 'crate'),
    wall('basin_dais_step', [7, 8.4, -4.2, -3], 1.2, 2.4, 'single crate: the step up to the two-crate stack', 'crate'),
    wall('arm_shelf_parapet', [10, 17.6, -18.6, -18], 1.2, 2.4, 'low parapet on the shelf ledge: the east lane turns onto the belvedere descent instead of dropping straight to the arm', 'parapet'),
    // v2: the basin had only two thin screens. A jumpable round planter beside the
    // zone gives a contested low perch and cover, clear of the zone, the
    // tower sweep and every authored basin route.
    roundWall('basin_round_planter', { kind: 'octagon', center: [12.3, -3.3], radius: 2.2 }, 0, 1.2,
      'jumpable octagonal planter: low perch and round cover beside the central zone'),
    // v2: a curved shelter bay where the east flank turns down to the terrace;
    // breaks the open courtyard without closing the 4.5-WU route beside it.
    roundWall('civic_curve', { kind: 'arc', center: [34, -50.5], r: 4.5, t: .7, a0: 135, a1: 225, n: 4 }, 2.4, 4.8,
      'curved courtyard shelter wall beside the east descent'),
  ],
  routes: [
    route('rear_arcade_loop', [[-24,3.6,-60],[-12,3.6,-60],[-12,3.6,-56],[-5,3.6,-56],[-5,3.6,-50]], 'west landing to the arrival court through the new rear arcade'),
    // v3: runs east of the new east-terrace ramp (x 9..17) instead of through it.
    route('east_court_loop', [[15,3.6,-49],[15,3.6,-46],[15,1.2,-38],[18,1.2,-37],[18,1.2,-28],[8,1.2,-28],[-4,1.2,-28]], 'arrival ramp to east cross street and back to civic court'),
    route('inner_market_loop', [[-11,1.2,-24],[-11,1.2,-20],[-11,0,-14],[-11,0,-9],[-8,0,-9],[-8,0,-3]], 'new inner descent rejoins the original low center route'),
    route('covered_market_loop', [[-25,0,-22],[-25,0,-16],[-28.5,0,-16],[-28.5,0,-9],[-25,0,-9]], 'covered quay beside the market partition and back to the low street'),
    route('court_arm_shelf', [[14,1.2,-28],[14,1.2,-20],[18.6,1.2,-19.4],[18.6,1.2,-18.01],[18.6,1.17,-17.99],[18.6,1.17,-17],[16.5,.225,-14],[16,0,-14],[14,0,-14]], 'cross street over the former pit, onto the belvedere descent and down to the arm'),
    route('east_turn_shelf', [[22,1.2,-24],[22,1.2,-19.3],[20.3,1.2,-19.3]], 'east turn continues onto the former crack'),
    route('civic_slot', [[25,2.4,-60],[20,2.4,-60],[20,2.4,-55]], 'east civic court reaches the arrival shoulder step'),
    route('civic_cross_gap', [[25,2.4,-50],[25,2.4,-47],[19.5,2.4,-47]], 'east civic court beside the civic cross ramp'),
    route('low_turn_corner', [[-24,0,-22],[-15,0,-22],[-15,0,-18.5]], 'low turn joins the inner market street footing'),
    route('court_east_terrace', [[19,1.2,-33],[17,1.2,-33],[9,3.6,-33],[4,3.6,-33],[4,3.6,-35.5]], 'cross street up the solid ramp onto the east court terrace'),
    route('basin_dais', [[8.5,0,4],[8.5,0,1.4],[8.5,1.2,-1.6],[7.4,1.2,-2.2]], 'basin floor up the dais slope beside the crate'),
    route('court_west_terrace', [[-11,1.2,-44],[-11,1.2,-42],[-11,3.6,-34],[-11,3.6,-32],[-7.6,3.6,-32]], 'courtyard foot up the solid ramp onto the west court terrace'),
  ],
  sightlines: [
    { id:'market-bridge-wall', wallId:'A_bridge_street_wall_rear', from:[-18,1.3,-5], to:[-10,1.3,-5] },
    { id:'courtyard-wall', wallId:'A_west_courtyard_facade', from:[-20,3,-40], to:[-12,3,-40] },
    { id:'basin-round-planter', wallId:'A_basin_round_planter', from:[17,.8,-3.3], to:[7,.8,-3.3] },
    { id:'court-axis', wallId:'A_court_axis_screen', from:[1,4.4,-33], to:[1,4.4,-26] },
    { id:'court-edge', wallId:'A_court_edge_screen', from:[-4,2.1,-24], to:[-4,2.1,-16] },
    { id:'court-west', wallId:'A_court_west_screen', from:[-11.3,5,-33], to:[-11.3,5,-25] },
    { id:'basin-lane', wallId:'A_basin_lane_screen', from:[9.3,3,-8], to:[9.3,3,1] },
    { id:'arm-parapet', wallId:'A_arm_shelf_parapet', from:[13,2.1,-22], to:[13,2.1,-12] },
    { id:'civic-curve', wallId:'A_civic_curve', from:[26,3.4,-50.5], to:[33.5,3.4,-50.5] },
  ],
});

// v5 centre (2026-12-10, owner chose a rebuild): a round raised island in the
// open low junction. Octagon apothem and the diagonal ramp that lands on its
// 45-degree face from the corner of each boarding deck (low end (10, 3.6, -10)).
const ISLAND = Object.freeze({ center: [0, 0], radius: 6.5, top: 4.8 });
const SIGNAL_SPLIT_X = -18.1; // 2.1 WU clear between the raised strip and the kiosk.
const ISLAND_A = ISLAND.radius * Math.cos(Math.PI / 8), ISLAND_FACE = ISLAND_A / Math.SQRT2;
const ISLAND_RAMP_RUN = 10 * Math.SQRT2 - ISLAND_A;
const islandRamp = { kind: 'octramp', center: ISLAND.center, radius: ISLAND.radius, yLow: 3.6, yTop: ISLAND.top,
  dir: [1, -1], run: ISLAND_RAMP_RUN, width: 5 };
// The tower and the main route climb that ramp, cross the corner slab (4.7),
// step onto the island top (4.8) and pass over the centre.
const islandClimb = [[10, 3.6, -10], [ISLAND_FACE, 4.7, -ISLAND_FACE], [2.55, 4.7, -2.55], [2.45, 4.8, -2.45], [0, 4.8, 0]];
const half = p => [-p[0] + 0, p[1], -p[2] + 0];

const kelpline = architecture('kelpline', {
  // Owner request (2026-12-10): no wall directly in front of the spawn. The
  // launch court opens straight onto its descent, as Splatoon 3 spawns do.
  // v5: the bridge-edge shelters stood on the removed bridge; the low service
  // cover stood where the island now is.
  removeObstacles: ['A_spawn_screen', 'A_bridge_edge', 'central_service_cover'],
  // v5: the centre was one flat 3.6 bridge running from boarding deck to
  // boarding deck over a hidden low junction, with nothing to hold. The three
  // bridge slabs are not built: the junction is an open low plaza (0) with the
  // splat zones, and in its middle a round island (4.8) one step above both
  // boarding decks (3.6), reached by a diagonal ramp from each deck corner and
  // otherwise by ink-climbing its walls from the plaza.
  removeFloors: ['central_west', 'central_solid', 'central_east'],
  floorRectOverrides: { A_boarding_main: [SIGNAL_SPLIT_X, 12, -32, -12.5] },
  centre: [{ id: 'central_island', rect: [-ISLAND_A, ISLAND_A, -ISLAND_A, ISLAND_A].map(n => Math.round(n * 1e6) / 1e6 + 0),
    y0: 0, y1: ISLAND.top, paint: true, walkable: true, style: 'island',
    role: 'round raised island in the open low plaza: the held centre, ink-climbable from the plaza',
    shape: { kind: 'octagon', center: ISLAND.center, radius: ISLAND.radius } }],
  // Objectives that rode the removed bridge follow the island. Zones (low plaza)
  // are unchanged; the tower keeps its two lanes on the boarding decks.
  rules: {
    tower: { path: [[7, 3.6, -28], [7, 3.6, -13], ...islandClimb, ...islandClimb.slice(0, -1).reverse().map(half), half([7, 3.6, -13]), half([7, 3.6, -28])] },
    rainmaker: { center: [0, ISLAND.top, 0] },
    clams: { pickupPoints: [[-18, 0, -16], [18, 0, 16], [24, 2.4, -32], [-24, 2.4, 32], [-26, 6, -48], [26, 6, 48], [0, ISLAND.top, 0]] },
  },
  // The frozen main route ran over the bridge; it now climbs our island ramp.
  // The frozen high flank ended on the bridge; it now ends at our deck edge
  // above the plaza.
  routeOverrides: {
    A_main: [[0,6,-68],[8,6,-68],[8,6,-66],[8,4.8,-60],[0,4.8,-54],[0,4.8,-50],[0,3.6,-42],[0,3.6,-32],[7,3.6,-16],[7,3.6,-13], ...islandClimb],
    A_high_flank: [[0,6,-68],[-8,6,-68],[-8,6,-63],[-34,6,-63],[-34,6,-56],[-34,6,-50],[-26,6,-50],[-26,6,-38],[-20,6,-38],[-12,3.6,-38],[-6,3.6,-38],[-6,3.6,-11]],
  },
  floors: [
    floor('concourse_approach_west', [-20, -16, -50, -44], 3.6, 'solid terminal abutment beside the new descent'),
    floor('concourse_approach_east', [-10, -8, -50, -44], 3.6, 'boarding shoulder beside the main approach'),
    floor('concourse_approach_landing', [-20, -8, -44, -42], 3.6, 'terminal loop merges with the boarding court'),
    // A two-wide landlocked slit separated the gantry ramp's side from the
    // boarding court. Close only this isolated service joint, flush with the
    // real passenger deck, not the outside water or the marked west drop.
    floor('boarding_joint', [-22, -12, -34, -32], 3.6, 'transfer landing between gantry ramp and boarding court', 'slab'),
    // Rebuild the boarding deck, not another floor atop it: the outer
    // strip rises over the lower street and returns to the same deck on
    // both ends. The unchanged inner deck carries the primary routes.
    // Full-width at the exit: a lengthwise seam through the turning area
    // can kick a decelerating squid into the water at the end of this deck.
    { ...floor('boarding_signal_corner', [-22, 12, -12.5, -10], 3.6, 'turning landing above the original deck edge', 3.0),
      sourceSupport: 'A_boarding_main' },
    floor('boarding_signal_walk', [-22, SIGNAL_SPLIT_X, -24, -16], 4.8, 'raised quay signal walk above the outer boarding deck', 3.0),
    floor('boarding_east_shoulder', [8, 12, -50, -42], 3.6, 'continuous shoulder between main ramp and cargo approach'),
    floor('terminal_lower_apron', [0, 12, -28, -10], 0, 'real covered ground under the boarding deck'),
    floor('freight_lower_street', [12, 20, -24, -16], 0, 'low service street joins the covered terminal to loading ramps'),
    floor('freight_low_landing', [12, 14, -16, -10], 0, 'low ramp landing reconnects with the central service floor'),
    floor('freight_quay_landing', [20, 24, -16, -10], 1.2, 'continuous quay joins the existing ferry finger'),
    // v3: the flat boarding deck had boards and screens stood on it. Cover on
    // the centre axis is now a raised departure terrace (+2.4: ramp or squid
    // climb) with crates on its front edge, as on the Tidewater court.
    floor('departure_terrace', [-4.4, 3.6, -20, -12.6], 6, 'raised departure terrace splits the centre axis in front of the bridge', 3.6),
  ],
  ramps: [
    ramp('concourse_loop_descent', [-16, -10, -50, -44], 'z', 4.8, 3.6, 'six-wide concourse-to-boarding alternative'),
    ramp('boarding_signal_north_ramp', [-22, SIGNAL_SPLIT_X, -32, -24], 'z', 3.6, 4.8, 'sloped entrance to the quay signal walk'),
    ramp('boarding_signal_south_ramp', [-22, SIGNAL_SPLIT_X, -16, -12.5], 'z', 4.8, 3.6, 'sloped exit to the central end of the existing boarding deck'),
    ramp('freight_quay_descent', [20, 26, -24, -16], 'z', 2.4, 1.2, 'six-wide freight loop from cargo court to the ferry quay'),
    ramp('freight_service_return', [14, 20, -16, -10], 'x', 0, 1.2, 'six-wide recovery between service street and ferry quay'),
    // Closes the lethal two-wide water slot between the two parallel ferry
    // ramps; together they now read as one broad loading ramp.
    ramp('freight_ramp_median', [26, 28, -24, -16], 'z', 2.4, 1.2, 'fills the gap between the two ferry ramps'),
    // Between the frozen high flank (x -6) and the main route's diagonal; it
    // replaces the old 12-long divider slab that stood on the flat deck.
    ramp('departure_terrace_ramp', [-4.4, -.6, -28, -20], 'z', 3.6, 6, 'departure terrace climbs from the rear deck', 3.6),
  ],
  walls: [
    wall('concourse_approach_facade', [-20, -18.6, -49, -43], 3.6, 7.8, 'terminal facade encloses one side of the new concourse loop'),
    wall('gantry_warehouse_side', [-38, -36.6, -50, -36], 6, 9.6, 'solid warehouse sidewall beside the upper transfer route'),
    wall('cargo_warehouse_side', [38.5, 40, -48, -30], 2.4, 7.8, 'long warehouse wall anchors the cargo deck to a building'),
    wall('cargo_warehouse_return', [32, 38.5, -48, -46.6], 2.4, 6.4, 'lower return wall forms an open loading court'),
    wall('terminal_ground_wall_rear', [10.6, 12, -25, -18], 0, 3, 'full-height lower terminal wall meets the boarding slab'),
    wall('terminal_ground_wall_front', [10.6, 12, -14, -10], 0, 3, 'four-wide opening connects the covered street to freight quay'),
    // The tower lane (x 4.5..9.5 for z > -30.5) stays clear. A jumpable round
    // gate dais at the main ramp foot gives a chest-high perch instead of a
    // screen stood on the flat deck.
    roundWall('boarding_gate_dais', { kind: 'octagon', center: [6, -38.4], radius: 2.4 }, 3.6, 4.8,
      'jumpable octagonal gate dais at the main ramp foot, outside the tower sweep'),
    // Crate on the departure terrace's front edge: head cover from the bridge side.
    // v3 also drops the two transfer walls that stood on the flat bridge deck;
    // the bridge is now the open ground between the two raised terraces (and
    // their faces fit the 2048 paint atlas budget the terrace needs).
    wall('departure_crate', [-3.6, -1.2, -13.8, -12.6], 6, 7.2, 'wood crate on the departure terrace front edge', 'crate'),
    // An under-deck pier carries the boarding deck and splits the long covered street.
    wall('service_kiosk_pier', [-14, -12.6, -23.5, -19.5], 0, 3, 'under-deck pier below the boarding kiosk', 'stone'),
    // v5: the diagonal ramp from our deck corner onto the island's 45-degree face.
    { ...roundWall('island_ramp', islandRamp, 3.0, ISLAND.top - .1, 'diagonal ramp from our boarding deck corner onto the central island'),
      style: 'ramp', walkable: true },
  ],
  routes: [
    route('concourse_loop', [[-13,4.8,-53],[-13,4.8,-50],[-13,3.6,-44],[-10,3.6,-44],[-10,3.6,-40],[-6,3.6,-38]], 'new concourse descent reconnects to boarding and high flank'),
    route('boarding_signal_walk', [[-19.6,3.6,-32.5],[-19.6,3.6,-32],[-19.6,4.8,-24],[-19.6,4.8,-16],[-19.6,3.6,-12.5],[-19.6,3.6,-11.2],[-16,3.6,-11.2]], 'quay signal walk alternative with a gradual entry and exit'),
    route('freight_service_loop', [[23,2.4,-29],[23,2.4,-24],[23,1.2,-16],[21,1.2,-13],[20,1.2,-13],[14,0,-13],[13,0,-13],[13,0,-16],[6,0,-16],[6,0,-8]], 'cargo to ferry quay to covered service street and low center'),
    route('loading_ramp_median', [[23,2.4,-31],[23,2.4,-26],[27,2.4,-25.2],[27,2.4,-24],[27,1.2,-16],[31,1.2,-13]], 'cargo court down the filled median to the ferry'),
    route('under_deck_pier', [[-24,0,-17],[-11,0,-17],[-4,0,-17],[-4,0,-9],[2,0,-9],[2,0,-16]], 'covered street past the pier to the low center and terminal apron'),
    route('boarding_gate_edge', [[10.6,3.6,-41],[10.6,3.6,-35],[8,3.6,-30],[8,3.6,-15],[11,3.6,-14]], 'ramp foot past the round gate dais onto the tower-lane deck'),
    route('departure_terrace', [[-2.5,3.6,-31],[-2.5,3.6,-28],[-2.5,6,-20],[-2.5,6,-16.5],[0,6,-16.5]], 'rear deck up the ramp onto the departure terrace'),
  ],
  sightlines: [
    { id:'boarding-gate', wallId:'A_boarding_gate_dais', from:[6,4.2,-41.5], to:[6,4.2,-34] },
    { id:'kiosk-pier', wallId:'A_service_kiosk_pier', from:[-22,1.05,-21.5], to:[-11,1.05,-21.5] },
    { id:'departure-crate', wallId:'A_departure_crate', from:[-2.4,7,-17], to:[-2.4,7,-6] },
    // v5: zone to zone across the low plaza now meets the island wall.
    { id:'central-island', wallId:'central_island', from:[-11,1.3,-1], to:[11,1.3,1] },
  ],
});

export const MAP3_ARCHITECTURE = Object.freeze({ tidewater, kelpline });
export function getMap3Architecture(id) { return MAP3_ARCHITECTURE[id] || null; }
