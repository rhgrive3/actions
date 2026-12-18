// stats.turf, turf.area, Flow and replication use newly claimed world area.
// Convert once at the score boundaries and once on eligible special charge.
// Rounded median of seven horizontal single-shot reference / measured-area
// ratios (see the behavior report). A fit for these paint masks, not an
// extracted Nintendo constant. Keep fractional credit across successive hits.
export const TURF_POINTS_PER_AREA = 0.30;
export const SPECIAL_PAINT_CHARGE_RATE = TURF_POINTS_PER_AREA;
export function turfPoints(area) {
  return Math.floor(area * TURF_POINTS_PER_AREA + 1e-9);
}
