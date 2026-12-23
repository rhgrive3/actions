// Stage presentation is prepared before the world transaction commits. The
// synchronous full facade registers the same descriptors for tools/legacy users.
export const STAGES = {};
const pending = new Map();
export function registerStageData(id, descriptor) { STAGES[id] = descriptor; }
const stageLoaders = new Map([
  ['cargo', () => import('./cargo/data.js').then(m => m.STAGE)],
  ['range', () => import('./range-data.js').then(m => m.STAGE)],
  ['tidewater', () => import('./tidewater/map3-stickers.js').then(m => ({drawMurals:m.drawTidewaterStickers, compactMuralAtlas:true}))],
  ['kelpline', () => import('./kelpline/map3-stickers.js').then(m => ({drawMurals:m.drawKelplineStickers, compactMuralAtlas:true, stripPlacements:m.kelplineStripPlacements}))],
]);
export async function prepareStageData(id) {
  const load = stageLoaders.get(id);
  if (STAGES[id] || !load) return;
  let request = pending.get(id);
  if (!request) {
    request = load()
      .then(descriptor => { registerStageData(id, descriptor); })
      .finally(() => pending.delete(id));
    pending.set(id, request);
  }
  await request;
}
