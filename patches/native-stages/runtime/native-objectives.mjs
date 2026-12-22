import { objectiveLayouts } from './objective-layouts.mjs';
import { nativeTowerBoarding } from './native-tower-boarding.mjs';
import { nativeTowerClearance } from './native-tower-clearance.mjs';
import { nativeArenaBasis } from './native-spawn.mjs';

export function referenceZones(id) {
  return objectiveLayouts[id]?.zones.map(([x, y, z, width, depth]) => ({
    center: [x, y, z], size: [width, depth], heightTolerance: .85
  }));
}

// Keep the checkpoint count at the reference mark even when a local detour
// changes its share of the total rail length. Checkpoint duration is in seconds.
export function referenceRail(layout) {
  const { path, center: centerIndex, stops, halfSize = 1.25, pedestalHeight = 1.2 } = layout;
  const distance = [0];
  for (let i = 1; i < path.length; i++) {
    distance.push(distance[i - 1] + Math.hypot(...path[i].map((v, k) => v - path[i - 1][k])));
  }
  const middle = distance[centerIndex], spans = [distance.at(-1) - middle, middle];
  const checkpoints = stops.map((teamStops, team) => teamStops.map(([index, hp, travelCount]) => ({
    progress: Math.abs(distance[index] - middle) / spans[team], count: hp * .6, travelCount
  })));
  const speeds = checkpoints.map((list, team) =>
    spans[team] / (60 - list.reduce((sum, stop) => sum + stop.count, 0)));
  return { path, centerIndex, halfSize, pedestalHeight, checkpoints, speeds, speed: (speeds[0] + speeds[1]) / 2 };
}

export function referenceTower(G, reachable) {
  const layout = objectiveLayouts[G.level.layout.id];
  if (!layout?.path) return null;
  const rail = referenceRail(layout);
  const { path, centerIndex, halfSize, pedestalHeight } = rail;
  const { origin, forward } = nativeArenaBasis(G.level);
  const project = ([x,,z]) => (x - origin.x) * forward.x + (z - origin.z) * forward.z;
  const endpoints = [project(path[0]), project(path.at(-1))];
  const body = G.physics.actorBody;
  const clearance = nativeTowerClearance(G.level, body, halfSize, pedestalHeight + .03);
  if (endpoints[0] >= -clearance.radius || endpoints[1] <= clearance.radius) return null;
  // Verify the whole swept volume against this build, including the base.
  if (path.some((p,i) => i && !clearance.clear(path[i-1], p))) return null;
  const boarding = nativeTowerBoarding(G, reachable, body, halfSize);
  const point = G.level.spawnPads[0].clone();
  const find = p => {
    const id = G.nav.nearest(point.set(...p), 1.2);
    return id < 0 ? null : boarding.find(id, p);
  };
  const approaches = path.map(find);
  // Airborne spans need not be boardable. The neutral platform must be.
  if (!approaches[centerIndex]) return null;
  return {
    ...rail, status: 'reference-adapted', localLift: pedestalHeight + .26,
    arenaSpan: { origin: [origin.x,origin.z], forward: [forward.x,forward.z],
      endpointProjection: endpoints, minimumHalfDepth: clearance.radius, bothHalvesVerified: true },
    boarding: { centerApproach: approaches[centerIndex], maxJumpHeight: boarding.maxJumpHeight, metrics: boarding.metrics,
      approaches: approaches.filter(Boolean), assurance: boarding.assurance },
    sourceClearance: { ...clearance.metrics, radius: clearance.radius, height: clearance.height,
      assurance: clearance.assurance }
  };
}
