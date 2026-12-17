// Versioned optional installer: startup owns boot and controls when this registers.
import { configureLocalOctopusAsset, hasLocalReferenceHair, registerLocalReferenceHeadInstaller } from '../src/game/octoling-local-model.js';
let mountDependencies;
function loadMountDependencies() {
  return mountDependencies ??= Promise.all([import('three'), import('../src/game/character-geo.js'), import('./mount.mjs')]);
}
import { NATIVE_PACK_HAIR_SLOTS } from '../src/game/player-look-labels.js';
async function mount(actor, species) {
  const octoling = species === 'oct';
  const requested = actor.style.referenceHair;
  const exact = hasLocalReferenceHair(actor.style);
  // The gallery stores an explicit source slot; the older menu still has its eight slots.
  const slotOverride = exact ? requested : NATIVE_PACK_HAIR_SLOTS[octoling ? 'octoling' : 'inkling'][actor.style.hair];
  if (!slotOverride) return null;
  const [T, { BONE_INDEX }, { mountInkWaveModel }] = await loadMountDependencies();
  if (actor._sourceMotionDisposed) return null;
  return mountInkWaveModel(actor, {
    THREE:T,BONE_INDEX,style:octoling?'octoling':'inkling',octoling,slotOverride,
    packedHair:true,assetRoot:new URL('./'+species+'/',import.meta.url),
  });
}
export function installGameModelPack() {
  configureLocalOctopusAsset(new URL('./swim/',import.meta.url));
  registerLocalReferenceHeadInstaller('inkling', actor=>mount(actor,'ink'));
  registerLocalReferenceHeadInstaller('octoling', actor=>mount(actor,'oct'));
}
