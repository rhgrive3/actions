// Versioned optional installer: startup owns boot and controls when this registers.
import { configureLocalOctopusAsset, hasLocalReferenceHair, registerLocalReferenceHeadInstaller } from '../src/game/octoling-local-model.js';
let mountDependencies;
function loadMountDependencies() {
  return mountDependencies ??= Promise.all([import('three'), import('../src/game/character-geo.js'), import('./mount.mjs')]);
}
import { NATIVE_PACK_HAIR_SLOTS } from '../src/game/player-look-labels.js';
function modelOptions(style, species) {
  const octoling = species === 'oct';
  // The gallery stores an explicit source slot; the older menu has its eight slots.
  const slotOverride = hasLocalReferenceHair(style) ? style.referenceHair
    : NATIVE_PACK_HAIR_SLOTS[octoling ? 'octoling' : 'inkling'][style.hair];
  return slotOverride ? {
    style: octoling ? 'octoling' : 'inkling', octoling, slotOverride,
    packedHair: true, assetRoot: new URL('./' + species + '/', import.meta.url),
  } : null;
}
async function mount(actor, species) {
  const options = modelOptions(actor.style, species);
  if (!options) return null;
  const [T, { BONE_INDEX }, { mountInkWaveModel }] = await loadMountDependencies();
  if (actor._sourceMotionDisposed) return null;
  return mountInkWaveModel(actor, { THREE: T, BONE_INDEX, ...options });
}
let profileModelData;
export function preloadProfileModelPack() {
  return profileModelData ??= (async () => {
    let profile;
    try { profile = JSON.parse(localStorage.getItem('inkwave.profile')); } catch {}
    const { resolveStyle } = await import('../src/game/character-style.js');
    // Mirror Game.boot's default name and Menus._style's FNV-1a seed for partial/old saves.
    const name = (profile?.name === undefined ? (await import('../src/i18n.js')).t('Player') : profile.name) || 'Player';
    let seed = 2166136261;
    for (let i = 0; i < name.length; i++) seed = Math.imul(seed ^ name.charCodeAt(i), 16777619);
    const style = resolveStyle(profile?.style, seed >>> 0);
    const options = modelOptions(style, style.species === 'octoling' ? 'oct' : 'ink');
    if (!options) return false;
    // This path explicitly excludes character-geo, actor construction and the swim assets.
    const [T, { preloadInkWaveModelData }] = await Promise.all([import('three'), import('./mount.mjs')]);
    await preloadInkWaveModelData(T, { ...options, slot: options.slotOverride });
    return true;
  })();
}
export function installGameModelPack() {
  configureLocalOctopusAsset(new URL('./swim/',import.meta.url));
  registerLocalReferenceHeadInstaller('inkling', actor=>mount(actor,'ink'));
  registerLocalReferenceHeadInstaller('octoling', actor=>mount(actor,'oct'));
}
