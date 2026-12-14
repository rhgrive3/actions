// Stage face metadata stays independent of the renderer for Level and tools.
export const freight = /_cargo_warehouse_(?:side|return)$/;
export const plantRoom = /_terminal_ground_wall_(?:rear|front)$/;
export const kelplineFreightWall = id => freight.test(id) || plantRoom.test(id);

export function freightWallFinish(id, pattern) {
  if (plantRoom.test(id)) return { color: '#adc4c0', pattern: pattern.tiles };
  if (freight.test(id)) return { color: id.endsWith('_return') ? '#c7a76d' : '#8fa6b0', pattern: pattern.metalpanel };
  return {};
}
