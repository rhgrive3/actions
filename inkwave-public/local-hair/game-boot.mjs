// Game entry: the pack models replace the built-in heads by default.
import * as T from 'three';
import { BONE_INDEX } from '../src/game/character-geo.js';
import { loadLocalOctopusAsset } from '../src/game/octoling-swim.js';
import { hasLocalReferenceHair, registerLocalReferenceHeadInstaller } from '../src/game/octoling-local-model.js';
import { mountInkWaveModel } from './mount.mjs';
import { NATIVE_PACK_HAIR_SLOTS } from '../src/game/player-look-labels.js';
function mount(actor, species) {
  const octoling = species === 'oct';
  const requested = actor.style.referenceHair;
  const exact = hasLocalReferenceHair(actor.style);
  // The gallery stores an explicit source slot; the older menu still has its eight slots.
  const slotOverride = exact ? requested : NATIVE_PACK_HAIR_SLOTS[octoling ? 'octoling' : 'inkling'][actor.style.hair];
  if (!slotOverride) return null;
  return mountInkWaveModel(actor, {
    THREE:T,BONE_INDEX,style:octoling?'octoling':'inkling',octoling,slotOverride,
    packedHair:true,assetRoot:new URL('./'+species+'/',import.meta.url),
  });
}
try { await loadLocalOctopusAsset(new URL('./swim/',import.meta.url)); }
catch (e) { console.warn('Optional archive octopus unavailable; using the built-in octopus.',e); }
registerLocalReferenceHeadInstaller('inkling', actor=>mount(actor,'ink'));
registerLocalReferenceHeadInstaller('octoling', actor=>mount(actor,'oct'));
await import('../patches/loading-cache/runtime/startup.mjs');
