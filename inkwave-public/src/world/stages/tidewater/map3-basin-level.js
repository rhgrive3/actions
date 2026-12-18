// Runtime revision of the original MAP3 design: lower the connected Tidewater
// basin tier, leaving its frozen survey, high routes, spawns and water intact.
const BASIN_Y = -1;
const BANK_SHELVES = new Set(['east_turn_shelf', 'court_arm_shelf']);
const BANK_RAMPS = new Set(['central_descent', 'inner_market_descent', 'belvedere_descent']);
const pairedId = id => id.replace(/^[AB]_/, '');
const lowerPoint = p => p[1] === 0 ? [p[0], BASIN_Y, p[2]] : p;
const lowY = y => y === 0 ? BASIN_Y : y;
const moveDown = y => +(y + BASIN_Y).toFixed(6);
const freeze = o => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.values(o).forEach(freeze);
    Object.freeze(o);
  }
  return o;
};

function floor(f) {
  const id = pairedId(f.id);
  // These are banks, not cantilevered bridges. Keep their old walkable
  // footprints, but carry the retaining faces below the waterline.
  if (BANK_SHELVES.has(id)) return { ...f, bottom: -4 };
  if (id === 'basin_dais')
    return { ...f, y: moveDown(f.y), bottom: moveDown(f.bottom) };
  if (f.y !== 0) return f;
  // Keep full-depth retaining sides; preserve the thickness of thin infill.
  return { ...f, y: BASIN_Y, bottom: f.bottom === -.6 ? moveDown(f.bottom) : f.bottom };
}

function ramp(r) {
  const id = pairedId(r.id);
  if (id === 'basin_dais_ramp')
    return { ...r, y0: moveDown(r.y0), y1: moveDown(r.y1) };
  if (r.y0 !== 0 && r.y1 !== 0) return r;
  let rect = r.rect;
  if (id === 'belvedere_descent') {
    // Extend the low end 2.35 WU over the arm, not out into the water.
    // At x=±18.6 it now meets the shelf at Y=1.2 without a step.
    rect = r.id.startsWith('A_') ? [13.65, ...rect.slice(1)] : [rect[0], -13.65, ...rect.slice(2)];
  }
  const y0 = lowY(r.y0), y1 = lowY(r.y1);
  return { ...r, rect, y0, y1,
    // The interior approaches sit on solid ground. Deliberately leave the
    // waterfront market return and the overhead market bridges as spans.
    ...(BANK_RAMPS.has(id) ? { solid: true, thickness: Math.abs(y1 - y0) + .75 } : {}),
    ...(id === 'market_return' ? { role: 'second high-market access, 41.4 percent grade' } : {}) };
}

const moveCover = new Set(['mid_screen', 'basin_round_planter', 'basin_lane_screen', 'basin_dais_step']);
function obstacle(o) {
  if (pairedId(o.id) === 'arm_shelf_parapet')
    return { ...o, y1: +(o.y0 + 2 * (o.y1 - o.y0)).toFixed(6) };
  // Free-standing cover keeps its height above the local floor; structural
  // pillars extend downward without detaching from the elevated market.
  if (moveCover.has(pairedId(o.id))) return { ...o, y0: moveDown(o.y0), y1: moveDown(o.y1) };
  return o.y0 === 0 ? { ...o, y0: BASIN_Y } : o;
}

function route(r) {
  const id = pairedId(r.id), side = r.id.startsWith('B_') ? -1 : 1;
  const belvedereY = x => BASIN_Y + (Math.abs(x) - 13.65) * (3.6 - BASIN_Y) / (24 - 13.65);
  const points = r.points.map(p => {
    const [x, y, z] = p;
    if (id === 'basin_dais') return [x, moveDown(y), z];
    if (id === 'east' && x === side * 16 && z === side * -14)
      return [side * 13.65, BASIN_Y, z];
    if (id === 'court_arm_shelf' && Math.abs(z) <= 18 && Math.abs(x) >= 13.65)
      return [x, +belvedereY(x).toFixed(6), z];
    return lowerPoint(p);
  });
  return { ...r, points };
}

export function lowerTidewaterBasin(stage, architecture) {
  const { zones, rainmaker, tower, clams } = stage.rules;
  const rules = { ...stage.rules,
    zones: zones.map(zone => ({ ...zone, y: lowY(zone.y) })),
    rainmaker: { ...rainmaker, center: lowerPoint(rainmaker.center) },
    tower: { ...tower, path: tower.path.map(lowerPoint) },
    clams: { ...clams, pickupPoints: clams.pickupPoints.map(lowerPoint) },
  };
  return freeze({
    stage: { ...stage, rules,
      floors: stage.floors.map(floor), ramps: stage.ramps.map(ramp),
      obstacles: stage.obstacles.map(obstacle), routes: stage.routes.map(route),
      drops: stage.drops.map(drop => ({ ...drop, to: lowerPoint(drop.to), note: drop.note?.replace('4.8-WU fall', '5.8-WU fall') })),
    },
    architecture: { ...architecture,
      floors: architecture.floors.map(floor), ramps: architecture.ramps.map(ramp),
      walls: architecture.walls.map(obstacle), routes: architecture.routes.map(route),
      sightlines: architecture.sightlines.map(line => ['basin-round-planter', 'basin-lane'].includes(line.id)
        ? { ...line, from: [line.from[0], moveDown(line.from[1]), line.from[2]],
          to: [line.to[0], moveDown(line.to[1]), line.to[2]] }
        : line),
    },
  });
}
