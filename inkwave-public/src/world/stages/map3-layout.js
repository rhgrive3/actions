// Public terrain generated from the frozen MAP3 coordinate records. The source
// contains both teams explicitly: putting these definitions in `half` would
// duplicate collision/paint faces. Other maps retain their existing builders.
import { B, R, PATTERN } from '../mapkit.js';
import { MAP3_STAGES, MAP3_SOURCE, getMap3Stage } from './map3-data.js';
import { MAP3_MINIMAP } from './map3-minimap.js';
import { lowerTidewaterBasin } from './tidewater/map3-basin-level.js';
import { map3FloorFinish } from './map3-floor-finish.js';
import { getMap3Architecture, map3ShapeBlocks, map3RampSupportBoxes } from './map3-architecture.js';
import { freightWallFinish } from './kelpline/map3-freight-materials.js';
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
  // Rounded walls are several boxes; outlining each top drew an H on them.
  round: () => map3FloorFinish('continuous'),
  // v5 Kelpline centre: the transfer island and its ramps. Plain poured
  // concrete; the perforated deck-plate print read as speckle at range.
  island: () => ({ color: '#b3b0a8', pattern: PATTERN.concrete, ...map3FloorFinish('freight') }),
  ramp: () => ({ color: '#c0ac84', pattern: PATTERN.rampboard, ...map3FloorFinish('boarding') }),
};
const wallLook = (style, palette) => WALL_LOOKS[style]?.(palette) || {};

const PALETTES = {
  tidewater: {
    floor: ['#c2c6bd', '#dfcdae', '#d8b89a', '#e4d8bf', '#d6e2db'],
    edge: '#628d8a', cover: '#e7daca', accent: '#658f8b', grate: '#526b74',
  },
  kelpline: {
    floor: ['#bdbdb6', '#c9c9c1', '#c8b491', '#d6d5cc', '#d8cbb3', '#c6c5bd'],
    edge: '#536d7a', cover: '#c5d3d0', accent: '#aa7455', grate: '#536873',
  },
};

function obstacleLook(stage, obstacle, palette) {
  if (obstacle.paint === false) return { color: palette.edge, pattern: PATTERN.metalpanel };
  if (/cargo|stack/.test(obstacle.id)) return { color: palette.accent, pattern: PATTERN.container };
  // The two market washstands are glazed brick. Keeping their masonry on
  // the original terrain mesh lets ink cover the broad, climbable faces.
  if (stage.id === 'tidewater' && /^(A|B)_mid_screen$/.test(obstacle.id)) {
    return { color: '#9ec6ba', pattern: PATTERN.brick };
  }
  return { color: palette.cover, pattern: PATTERN.render };
}

// Use the existing finishes as materials, not as zone colours. The boarded
// gangway reads as one assembly (both slopes and its landing); uninterrupted
// passenger concrete retains the same tint across the underlying boxes.
const KELPLINE_PASSENGER_CONCRETE = '#cdc9ba';
const KELPLINE_GANGWAY_STEEL = '#99a2a5';
const KELPLINE_FREIGHT_PAVEMENT = '#989fa1';
const KELPLINE_SERVICE_PAVEMENT = '#a0a5a2';

function floorStyle(stage, floor) {
  const p = PALETTES[stage.id];
  if (floor.material === 'grate') return { color: p.grate, pattern: PATTERN.grate, grate: true };
  if (floor.id.endsWith('_spawn')) return { color: '#ebe5d5', pattern: PATTERN.spawn };
  const color = p.floor[Math.round(floor.y / 1.2)] || p.floor[0];
  // Material follows the place's use, not only its height. These are the
  // existing ink-aware texlib layers: no coplanar overlays hide painted turf.
  if (stage.id === 'kelpline') {
    const top = (color, pattern, finish = 'continuous') => ({ color, pattern, ...map3FloorFinish(finish) });
    // Public boarding surfaces and freight paving have different scales and
    // markings. The stripes, bolts and worn bay joints live under wet ink.
    if (/_departure_terrace$/.test(floor.id)) {
      // Riveted transfer plinth: the original sea-freight stencil is printed
      // on the outward wall IN the level material, so ink covers the lettering.
      const look = top('#b9b4aa', PATTERN.concrete, 'freight');
      return { ...look, mural: [...look.mural, { n: [0, 0, 1], id: 3 }, { n: [0, 0, -1], id: 3 }] };
    }
    if (/headhouse|rear_concourse/.test(floor.id)) return top('#e1c59a', PATTERN.tiles);
    if (floor.id === 'central_service') return top('#bdb8ad', PATTERN.concrete, 'freight');
    if (/_boarding_signal_walk$/.test(floor.id))
      return top(KELPLINE_GANGWAY_STEEL, PATTERN.gangdeck, 'boarding');
    if (/_boarding_(main|west|joint|rear|east_shoulder|signal_corner)$/.test(floor.id))
      return top(KELPLINE_PASSENGER_CONCRETE, PATTERN.concrete,
        /_boarding_(main|rear|signal_corner)$/.test(floor.id) ? 'boarding' : 'continuous');
    if (/terminal_lower_apron|freight_lower_street|freight_low_landing/.test(floor.id))
      return top(KELPLINE_SERVICE_PAVEMENT, PATTERN.asphalt, 'freight');
    if (/cargo/.test(floor.id)) return top(KELPLINE_FREIGHT_PAVEMENT, PATTERN.asphalt, 'freight');
    if (/service|recovery_foot/.test(floor.id)) return top(KELPLINE_SERVICE_PAVEMENT, PATTERN.asphalt);
    if (/freight_quay_landing|ferry$/.test(floor.id)) return top('#c6c1ae', PATTERN.pavers, 'freight');
    if (/quay|outer_foot/.test(floor.id)) return top('#c6c1ae', PATTERN.concrete);
    if (/_high_gantry$/.test(floor.id)) return top('#b6b3ab', PATTERN.concrete, 'boarding');
    if (/high_neck|outer_top/.test(floor.id)) return top('#c0bcb2', PATTERN.concrete);
    return top('#dfd4b9', PATTERN.tiles);
  }
  // The centre and arrival are civic squares; the timber boards belong on
  // the elevated market, not the public street *below* its hall. All finish
  // marks are terrain substrate, so ink covers them. Flush paving across
  // adjoining records uses one world phase instead of restarting each slab.
  const surface = (color, pattern, finish = 'continuous') =>
    ({ color, pattern, ...map3FloorFinish(finish) });
  if (floor.id === 'C_basin' || /^(A|B)_(arrival|lower_court)$/.test(floor.id))
    return surface('#d7cbb4', PATTERN.pavers, 'marketPavers');
  if (/_(market_hall|market_edge|market_bridge|basin_dais)$/.test(floor.id))
    return surface('#c8a27a', PATTERN.planks, 'marketTimber');
  if (/court_east_terrace/.test(floor.id)) return surface('#c99a7e', PATTERN.brick);
  if (/court_west_terrace/.test(floor.id)) return surface('#c9d9d2', PATTERN.tiles);
  if (/inner_street/.test(floor.id)) return surface('#a8aba3', PATTERN.asphalt);
  if (/market_rear/.test(floor.id)) return surface('#d2b097', PATTERN.brick);
  if (/east_forecourt/.test(floor.id)) return surface('#e2bf98', PATTERN.pavers);
  if (/court_cross|east_turn|court_arm_shelf/.test(floor.id)) return surface('#c3c4b8', PATTERN.concrete);
  if (/east_terrace/.test(floor.id)) return surface('#d3d6cc', PATTERN.concrete);
  if (/^C_(west|east)_underpass$/.test(floor.id)) return surface('#b0b8ad', PATTERN.concrete, 'marketPavers');
  if (/market_ground_arcade|low_|central_arm/.test(floor.id)) return surface('#b0b8ad', PATTERN.concrete);
  if (/civic|belvedere/.test(floor.id)) return surface('#dfdcc7', PATTERN.tiles);
  if (/west_terrace/.test(floor.id)) return surface('#cfb293', PATTERN.pavers);
  return surface('#d7cbb4', PATTERN.pavers);
}

// The three adjacent cargo-to-quay records form one loading incline; all
// share one world-space bay grid, not three independent edge outlines.
function kelplineRampStyle(id) {
  if (/_boarding_signal_(?:north|south)_ramp$/.test(id))
    return { color: KELPLINE_GANGWAY_STEEL, pattern: PATTERN.gangdeck, ...map3FloorFinish('continuous') };
  if (/cargo|freight|ferry_to_center/.test(id))
    return { color: KELPLINE_FREIGHT_PAVEMENT, pattern: PATTERN.asphalt, ...map3FloorFinish('freight') };
  if (/main_descent|gantry_to_boarding|boarding_recovery|concourse_loop_descent|departure_terrace_ramp/.test(id))
    return { color: '#cbc6b9', pattern: PATTERN.concrete, ...map3FloorFinish('boarding') };
  return { color: '#c8c6ac', pattern: PATTERN.concrete, ...map3FloorFinish('continuous') };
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
    ...(stage.id === 'kelpline' ? kelplineRampStyle(ramp.id) : {
      // Ink is composited over the true slope; no extra quad or step.
      color: '#dbc7a6',
      ...(/_(market_west_rise|market_return|basin_dais_ramp)$/.test(ramp.id)
        ? map3FloorFinish('marketTimber')
        : /_(main_descent|central_descent|east_court_descent)$/.test(ramp.id)
          ? map3FloorFinish('marketPavers') : {}),
      pattern: /market_west_rise|market_return|basin_dais_ramp/.test(ramp.id) ? PATTERN.rampboard
        : /low_street_entry|inner_market_descent/.test(ramp.id) ? PATTERN.gangdeck
        : /arrival_ramp|court_east_terrace_ramp|court_west_terrace_ramp/.test(ramp.id) ? PATTERN.stonestep
        : PATTERN.concrete,
    }),
  });
}

// In-arena prints are assigned to real inkable faces. Opposing halves use
// inverse normals so the hand-picked face-local placement does not mirror text.
const FACE_PRINTS = {
  tidewater: [
    ['mid_screen', [0,0,-1], 4], ['mid_screen', [0,0,1], 4],
    ['market_screen', [0,0,-1], 5],
    ['west_courtyard_facade', [1,0,0], 6], ['belvedere', [0,0,1], 7],
    ['east_forecourt_screen', [0,0,1], 8], ['market_arcade_partition', [1,0,0], 9],
    ['bridge_street_wall_rear', [0,0,-1], 10],
    ['bridge_street_wall_front', [0,0,-1], 0],
  ],
  kelpline: [
    ['departure_terrace', [1,0,0], 4], ['gantry_warehouse_side', [1,0,0], 6],
    ['cargo_warehouse_return', [0,0,1], 7], ['terminal_ground_wall_rear', [1,0,0], 8],
    ['service_kiosk_pier', [1,0,0], 9],
    // At eye level on the passenger route, outside the window and route
    // boards. The paper and spray live in the inkable wall, never above it.
    ['concourse_kiosk', [0,0,-1], 9], ['boarding_kiosk', [0,0,1], 9],
    ['boarding_kiosk', [1,0,0], 11], ['boarding_kiosk', [-1,0,0], 11],
    ['departure_terrace', [-1,0,0], 10],
    // Working quays and under-deck service passage; keep the access hatch,
    // sight glass, straps and freight labels clear.
    ['cargo_warehouse_side', [-1,0,0], 4], ['cargo_stack', [0,0,-1], 10],
    ['gantry_cargo', [0,0,-1], 9], ['quay_cargo', [-1,0,0], 9],
    ['service_cover', [-1,0,0], 9], ['ferry_cover', [-1,0,0], 9],
    ['terminal_ground_wall_front', [1,0,0], 8], ['service_kiosk_pier', [-1,0,0], 8],
  ],
};
function applyMap3Prints(stageId, blocks) {
  const byTag = new Map(blocks.map(b => [b.tag, b]));
  const add = (box, n, id) => { if (box) box.mural = [...(box.mural || []), {n,id}]; };
  for (const [tag, n, id] of FACE_PRINTS[stageId]) {
    add(byTag.get('A_' + tag), n, id);
    add(byTag.get('B_' + tag), n.map(v => -v), id);
  }
  if (stageId === 'tidewater') {
    // Composite ID 13 retains marketPavers and samples mural atlas row 11.
    const basin = byTag.get('C_basin');
    basin.mural = [{ n: [0,1,0], id: 13 }];
    // Mid-channel sidewalls, not the overhead grate or a playable top. The
    // two marks live between the quay coping and real water below.
    add(byTag.get('C_west_underpass'), [0,0,-1], 3);
    add(byTag.get('C_east_underpass'), [0,0,1], 3);
  }
}

export function createMap3Layout(stageOrId) {
  const source = typeof stageOrId === 'string' ? getMap3Stage(stageOrId) : stageOrId;
  if (!source || !PALETTES[source.id]) throw new Error('Unknown MAP3 stage');
  const p = PALETTES[source.id];
  const authored = getMap3Architecture(source.id);
  const { stage, architecture } = source.id === 'tidewater'
    ? lowerTidewaterBasin(source, authored) : { stage: source, architecture: authored };
  // The frozen source stays untouched; owner-removed obstacles (the screens
  // directly in front of each spawn) are simply not built or dressed.
  const removed = new Set(architecture.removedObstacles || []);
  const obstacles = Object.freeze(stage.obstacles.filter(o => !removed.has(o.id)));
  // Owner-rebuilt frozen floors (the Kelpline bridge) are likewise not built.
  const removedFloors = new Set(architecture.removedFloors || []);
  const floors = Object.freeze(stage.floors.filter(f => !removedFloors.has(f.id))
    .map(f => architecture.floorRectOverrides?.[f.id] ? Object.freeze({ ...f, rect: architecture.floorRectOverrides[f.id] }) : f));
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
      // Harbour warehouses are brick and the passenger front is cream, so the
      // two upper routes are told apart by their buildings.
      ...(stage.id === 'kelpline' && /_gantry_warehouse_side$/.test(w.id) ? { color: '#c98a70', pattern: PATTERN.brick } : {}),
      ...(stage.id === 'kelpline' && /_concourse_approach_facade$/.test(w.id) ? { color: '#e2d3ad' } : {}),
      ...wallLook(w.style, PALETTES[stage.id] || {}),
      ...(stage.id === 'kelpline' ? freightWallFinish(w.id, PATTERN) : {}),
      // Use the original wall material path under ink, not a second facade.
      ...(stage.id === 'tidewater' && /_bridge_street_wall_(?:front|rear)$/.test(w.id)
        ? { color: '#dfbc98', pattern: PATTERN.brick } : {}),
      ...(stage.id === 'tidewater' && /inner_market_party_wall$/.test(w.id)
        ? { mural: [{ n: [w.id.startsWith('A_') ? -1 : 1, 0, 0], id: 1 }] } : {}),
      ...(stage.id === 'tidewater' && /arrival_arcade_wall$/.test(w.id)
        ? { mural: [{ n: [0, 0, w.id.startsWith('A_') ? 1 : -1], id: 2 }] } : {}),
    };
    // Rounded walls are the same mapkit OCT/ARC oriented boxes other stages use.
    if (w.shape) {
      const parts = map3ShapeBlocks(w.shape, w.y0, w.y1, { ...style, bevel: 0 });
      if (stage.id === 'kelpline' && w.id === 'central_island') {
        // OCT's full-width centre slab owns the two exterior X normals; don't
        // repeat the marking on all seven overlapping pieces of the octagon.
        parts[0].mural = [...style.mural, { n: [1,0,0], id: 12 }, { n: [-1,0,0], id: 12 }];
        parts[1].mural = [...style.mural, { n: [0,0,1], id: 5 }];
        parts[2].mural = [...style.mural, { n: [0,0,-1], id: 5 }];
        // The two diagonals without a boarding ramp face the low plaza.
        // Keep this on the true outward normal, not on an overlapping arm.
        for (const slab of parts.slice(3)) {
          const [x,,z] = slab.center;
          if (x * z > 0) {
            const d = Math.sign(x) * Math.SQRT1_2;
            slab.mural = [...style.mural, { n: [d,0,d], id: 10 }];
          }
        }
      }
      return parts;
    }
    return [B(w.rect[0], w.rect[1], w.y0, w.y1, w.rect[2], w.rect[3], style)];
  }));
  applyMap3Prints(stage.id, single);
  return {
    id: stage.id,
    bounds: { minX: stage.bounds[0], maxX: stage.bounds[1], minZ: stage.bounds[2], maxZ: stage.bounds[3] },
    spawnPads: stage.spawns.map(s => [...s.point]),
    homeSuperJumpPoints: stage.spawns.map(s => [...s.point]),
    spawnBarrier: 4.2,
    waterY: stage.waterY,
    envBoats: false,
    // Keep the 2K paint-texel density on the rebuilt boarding deck, but
    // don't repack the previous Kelpline layout or any other stage.
    ...(stage.id === 'kelpline' && architecture.floorRectOverrides?.A_boarding_main
      ? { paintAtlasRetryPacking: true } : {}),
    // Multi-level remote flank routes can exceed the legacy 6,000 A* pops.
    // This opt-in is measured against both maps and does not affect other maps.
    navPathMaxIter: 12000,
    single, half: [],
    // The complete immutable source is available to structural art, rule
    // objectives, navigation diagnostics and browser probes without copying it.
    map3: source,
    map3Architecture: architecture,
    map3Obstacles: obstacles,
    map3Floors: floors,
    map3Playable: playable,
    map3Source: MAP3_SOURCE,
    minimapProjection: MAP3_MINIMAP,
    decor: { lamps: [], palms: [], flags: [] },
    intro: { from: [22, 17, 12], lookFrom: [0, stage.id === 'tidewater' ? stage.rules.zones[0].y : 3.6, 0], toBack: 3 },
  };
}

export const MAP3_LAYOUTS = Object.freeze(Object.fromEntries(
  Object.keys(MAP3_STAGES).map(id => [id, createMap3Layout(id)]),
));
