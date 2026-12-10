// Public terrain generated from the frozen MAP3 coordinate records. The source
// contains both teams explicitly: putting these definitions in `half` would
// duplicate collision/paint faces. Other maps retain their existing builders.
import { B, R, PATTERN } from '../mapkit.js';
import { MAP3_STAGES, MAP3_SOURCE, getMap3Stage } from './map3-data.js';
import { MAP3_MINIMAP } from './map3-minimap.js';
import { getMap3Architecture, map3ShapeBlocks, map3RampSupportBoxes } from './map3-architecture.js';
export { getMap3Stage };

// Extension walls are not all building facades: wood and plastic crates,
// ledge parapets, boards and stone piers take their own existing texture
// patterns so the added cover does not repeat one slab. Facade and round
// walls keep the stage default.
const WALL_LOOKS = {
  crate: () => ({ color: '#b98d5f', pattern: PATTERN.wood, bevel: .05 }),
  pcrate: () => ({ color: '#d6ae4c', pattern: PATTERN.container, bevel: .05 }),
  parapet: () => ({ color: '#d9d1bd', pattern: PATTERN.render, bevel: .06 }),
  board: () => ({ color: '#56656e', pattern: PATTERN.metalpanel, bevel: .05 }),
  stone: () => ({ color: '#c7c2b8', pattern: PATTERN.brick, bevel: .1 }),
  // v5 Kelpline centre: a steel transfer island and its ramps.
  island: () => ({ color: '#8cabb3', pattern: PATTERN.nonslip }),
  ramp: () => ({ color: '#c0ac84', pattern: PATTERN.rampboard }),
};
const wallLook = (style, palette) => WALL_LOOKS[style]?.(palette) || {};

const PALETTES = {
  tidewater: {
    floor: ['#c2c6bd', '#dfcdae', '#d8b89a', '#e4d8bf', '#d6e2db'],
    edge: '#628d8a', cover: '#e7daca', accent: '#658f8b', grate: '#526b74',
  },
  kelpline: {
    floor: ['#aebbc2', '#c3ccca', '#c8b491', '#d3d9d1', '#d8cbb3', '#b6c8c6'],
    edge: '#536d7a', cover: '#c5d3d0', accent: '#aa7455', grate: '#536873',
  },
};

function obstacleLook(stage, obstacle, palette) {
  if (obstacle.paint === false) return { color: palette.edge, pattern: PATTERN.metalpanel };
  if (/cargo|stack/.test(obstacle.id)) return { color: palette.accent, pattern: PATTERN.container };
  // The two market washstands are glazed brick. Keeping their masonry on
  // the original terrain mesh lets ink cover the broad, climbable faces.
  if (stage.id === 'tidewater' && /^(A|B)_mid_screen$/.test(obstacle.id)) {
    return { color: '#bb8064', pattern: PATTERN.brick };
  }
  return { color: palette.cover, pattern: PATTERN.render };
}

function floorStyle(stage, floor) {
  const p = PALETTES[stage.id];
  if (floor.material === 'grate') return { color: p.grate, pattern: PATTERN.grate, grate: true };
  if (floor.id.endsWith('_spawn')) return { color: '#ebe5d5', pattern: PATTERN.spawn };
  const color = p.floor[Math.round(floor.y / 1.2)] || p.floor[0];
  // Material follows the place's use, not only its height. These are the
  // existing ink-aware texlib layers: no coplanar overlays hide painted turf.
  if (stage.id === 'kelpline') {
    // v3: the departure terrace, rear boarding tiles and the covered street read apart.
    if (/departure_terrace|headhouse|rear_concourse/.test(floor.id)) return { color: '#e1c59a', pattern: PATTERN.tiles };
    // v5: the open low plaza around the island is paved, not a service street.
    if (floor.id === 'central_service') return { color: '#d7c6a4', pattern: PATTERN.pavers };
    if (/boarding_rear/.test(floor.id)) return { color: '#cfdfd7', pattern: PATTERN.tiles };
    if (/terminal_lower_apron|freight_lower_street|freight_low_landing/.test(floor.id)) return { color: '#9eaaa6', pattern: PATTERN.asphalt };
    if (/cargo/.test(floor.id)) return { color: '#aab6aa', pattern: PATTERN.yard };
    if (/service|recovery_foot/.test(floor.id)) return { color: '#919f9d', pattern: PATTERN.asphalt };
    if (/quay|outer_foot|ferry/.test(floor.id)) return { color: '#d1c9b4', pattern: PATTERN.concrete };
    if (/gantry|high_neck|outer_top/.test(floor.id)) return { color: '#92aab0', pattern: PATTERN.nonslip };
    if (/boarding|central_/.test(floor.id)) return { color: '#b0cac2', pattern: PATTERN.gangdeck };
    return { color: '#dfd4b9', pattern: PATTERN.tiles };
  }
  // v3: the raised court terraces, streets, quays and forecourts each read as
  // their own place (deck, tiles, brick, asphalt) instead of one paver field.
  if (/court_east_terrace/.test(floor.id)) return { color: '#c99a7e', pattern: PATTERN.brick };
  if (/court_west_terrace/.test(floor.id)) return { color: '#c9d9d2', pattern: PATTERN.tiles };
  if (/basin_dais/.test(floor.id)) return { color: '#c8a27a', pattern: PATTERN.planks };
  if (/inner_street/.test(floor.id)) return { color: '#a8aba3', pattern: PATTERN.asphalt };
  if (/market_rear/.test(floor.id)) return { color: '#d2b097', pattern: PATTERN.brick };
  if (/east_forecourt/.test(floor.id)) return { color: '#e2bf98', pattern: PATTERN.pavers };
  if (/court_cross|east_turn|court_arm_shelf/.test(floor.id)) return { color: '#c3c4b8', pattern: PATTERN.concrete };
  if (/east_terrace/.test(floor.id)) return { color: '#d3dccf', pattern: PATTERN.nonslip };
  if (/market/.test(floor.id)) return { color, pattern: PATTERN.planks };
  if (/low_|underpass|central_arm/.test(floor.id)) return { color: '#b0b8ad', pattern: PATTERN.concrete };
  if (/arrival|civic|lower_court|belvedere/.test(floor.id)) return { color: '#dfdcc7', pattern: PATTERN.tiles };
  if (/west_terrace/.test(floor.id)) return { color: '#cfb293', pattern: PATTERN.pavers };
  return { color: '#d7cbb4', pattern: PATTERN.pavers };
}

function rampDefinition(stage, ramp) {
  const [x0, x1, z0, z1] = ramp.rect;
  const alongX = ramp.axis === 'x';
  const a = alongX ? [x0, ramp.y0, (z0 + z1) / 2] : [(x0 + x1) / 2, ramp.y0, z0];
  const b = alongX ? [x1, ramp.y1, (z0 + z1) / 2] : [(x0 + x1) / 2, ramp.y1, z1];
  const run = alongX ? x1 - x0 : z1 - z0;
  const rise = Math.abs(ramp.y1 - ramp.y0);
  // Level.R measures thickness normal to its sloped top, whereas MAP3 specifies
  // a vertical .6 WU slab. Multiplying by cos(theta) makes the underside exactly
  // .6 below that top at any shared XZ. `thin` prevents the default filled wedge
  // from blocking an underpass. The existing .6 sloped low toe stays buried in
  // the adjoining lower floor; its actual OBB is exercised by runtime tests.
  const thickness = ramp.thickness * run / Math.hypot(run, rise);
  return R(a[1] <= b[1] ? a : b, a[1] <= b[1] ? b : a, alongX ? z1 - z0 : x1 - x0, {
    // `solid` ramps climb onto a raised terrace from its own floor, so their
    // wedge is filled down to that floor and no slit opens under the slope.
    tag: ramp.id, thin: !ramp.solid, thickness, bevel: 0,
    color: stage.id === 'tidewater' ? '#dbc7a6' : PALETTES[stage.id].floor[Math.round(Math.min(ramp.y0, ramp.y1) / 1.2)],
    // Public promenades and market climbs use materials from the spaces
    // they lead to: warm civic paving, timber hall and metal service decking.
    // Change the base material, never lay opaque geometry over painted turf.
    pattern: stage.id !== 'tidewater' ? PATTERN.concrete
      : /market_west_rise|market_return|basin_dais_ramp/.test(ramp.id) ? PATTERN.rampboard
      : /low_street_entry|inner_market_descent/.test(ramp.id) ? PATTERN.gangdeck
      : /arrival_ramp|court_east_terrace_ramp|court_west_terrace_ramp/.test(ramp.id) ? PATTERN.stonestep
      : PATTERN.concrete,
  });
}

export function createMap3Layout(stageOrId) {
  const stage = typeof stageOrId === 'string' ? getMap3Stage(stageOrId) : stageOrId;
  if (!stage || !PALETTES[stage.id]) throw new Error('Unknown MAP3 stage');
  const p = PALETTES[stage.id];
  const architecture = getMap3Architecture(stage.id);
  // The frozen source stays untouched; owner-removed obstacles (the screens
  // directly in front of each spawn) are simply not built or dressed.
  const removed = new Set(architecture.removedObstacles || []);
  const obstacles = Object.freeze(stage.obstacles.filter(o => !removed.has(o.id)));
  // Owner-rebuilt frozen floors (the Kelpline bridge) are likewise not built.
  const removedFloors = new Set(architecture.removedFloors || []);
  const floors = Object.freeze(stage.floors.filter(f => !removedFloors.has(f.id)));
  // Walkable shaped walls (the Kelpline island) are listed as playable floors
  // by their plan bounds and top, so HUD and objective queries see a floor.
  const walkable = architecture.walls.filter(w => w.walkable && w.shape?.kind === 'octagon')
    .map(w => Object.freeze({ id: w.id, rect: w.rect, y: w.y1, bottom: w.y0, material: 'solid', role: w.role, shape: w.shape }));
  // Rule records follow rebuilt terrain per key (zones are never overridden).
  const ruleOverrides = architecture.ruleOverrides || {};
  const rules = Object.freeze(Object.fromEntries(Object.entries(stage.rules).map(([key, value]) =>
    [key, ruleOverrides[key] ? Object.freeze({ ...value, ...ruleOverrides[key] }) : value])));
  const playable = Object.freeze({ ...stage, rules,
    floors: Object.freeze([...floors, ...architecture.floors, ...walkable]),
    ramps: Object.freeze([...stage.ramps, ...architecture.ramps]),
    obstacles: Object.freeze([...obstacles, ...architecture.walls]),
    routes: Object.freeze([...stage.routes.map(r => architecture.routeOverrides?.[r.id]
      ? Object.freeze({ ...r, points: architecture.routeOverrides[r.id], sourcePoints: r.points }) : r), ...architecture.routes]),
  });
  const single = floors.map(f => B(f.rect[0], f.rect[1], f.bottom, f.y, f.rect[2], f.rect[3], {
    ...floorStyle(stage, f), tag: f.id, bevel: 0,
  }));
  single.push(...stage.ramps.map(r => rampDefinition(stage, r)));
  single.push(...obstacles.map(o => B(o.rect[0], o.rect[1], o.y0, o.y1, o.rect[2], o.rect[3], {
    tag: o.id, paint: o.paint !== false,
    bevel: stage.id === 'kelpline' ? .16 : /sea_lip/.test(o.id) ? .08 : /spawn/.test(o.id) ? .12 : .22,
    ...obstacleLook(stage, o, p),
  })));
  single.push(...architecture.floors.map(f => B(f.rect[0], f.rect[1], f.bottom, f.y, f.rect[2], f.rect[3], {
    ...floorStyle(stage, f), tag: f.id, bevel: 0,
  })));
  single.push(...architecture.ramps.flatMap(r => [rampDefinition(stage, r),
    ...map3RampSupportBoxes(r).map(([x0, x1, y0, y1, z0, z1]) => B(x0, x1, y0, y1, z0, z1, {
      tag: r.id, paint: true, bevel: 0, color: p.cover, pattern: PATTERN.concrete,
    }))]));
  single.push(...architecture.walls.flatMap(w => {
    const style = {
      tag: w.id, paint: true, bevel: .04,
      color: stage.id === 'tidewater' ? '#dcd5bf' : '#c9d2c9',
      pattern: stage.id === 'tidewater' ? PATTERN.render : PATTERN.concrete,
      ...wallLook(w.style, PALETTES[stage.id] || {}),
      ...(stage.id === 'tidewater' && /inner_market_party_wall$/.test(w.id)
        ? { mural: [{ n: [w.id.startsWith('A_') ? -1 : 1, 0, 0], id: 1 }] } : {}),
      ...(stage.id === 'tidewater' && /arrival_arcade_wall$/.test(w.id)
        ? { mural: [{ n: [0, 0, w.id.startsWith('A_') ? 1 : -1], id: 2 }] } : {}),
    };
    // Rounded walls are the same mapkit OCT/ARC oriented boxes other stages use.
    if (w.shape) return map3ShapeBlocks(w.shape, w.y0, w.y1, { ...style, bevel: 0 });
    return [B(w.rect[0], w.rect[1], w.y0, w.y1, w.rect[2], w.rect[3], style)];
  }));
  return {
    id: stage.id,
    bounds: { minX: stage.bounds[0], maxX: stage.bounds[1], minZ: stage.bounds[2], maxZ: stage.bounds[3] },
    spawnPads: stage.spawns.map(s => [...s.point]),
    homeSuperJumpPoints: stage.spawns.map(s => [...s.point]),
    spawnBarrier: 4.2,
    waterY: stage.waterY,
    envBoats: false,
    // Multi-level remote flank routes can exceed the legacy 6,000 A* pops.
    // This opt-in is measured against both maps and does not affect other maps.
    navPathMaxIter: 12000,
    single, half: [],
    // The complete immutable source is available to structural art, rule
    // objectives, navigation diagnostics and browser probes without copying it.
    map3: stage,
    map3Architecture: architecture,
    map3Obstacles: obstacles,
    map3Floors: floors,
    map3Playable: playable,
    map3Source: MAP3_SOURCE,
    minimapProjection: MAP3_MINIMAP,
    decor: { lamps: [], palms: [], flags: [] },
    intro: { from: [22, 17, 12], lookFrom: [0, stage.id === 'kelpline' ? 3.6 : 0, 0], toBack: 3 },
  };
}

export const MAP3_LAYOUTS = Object.freeze(Object.fromEntries(
  Object.keys(MAP3_STAGES).map(id => [id, createMap3Layout(id)]),
));
