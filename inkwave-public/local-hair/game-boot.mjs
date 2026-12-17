// Game entry: the pack models replace the built-in heads by default.
import * as T from 'three';
import { BONE_INDEX } from '../src/game/character-geo.js';
import { loadLocalOctopusAsset } from '../src/game/octoling-swim.js';
import { hasLocalReferenceHair, registerLocalReferenceHeadInstaller } from '../src/game/octoling-local-model.js';
import { mountInkWaveModel } from './mount.mjs';
const octoSlots = ['000','002','003','004','001','007','005','006'];
// Built-in menu order (Tide, Spike, Twin, Bob, Pony, Crest, Knot, Swoop)
// mapped to the closest pack style.
const inkSlots = ['000','007','002','001','005','011','006','003'];
function mount(actor, species) {
  const octoling = species === 'oct';
  const requested = actor.style.referenceHair;
  const exact = hasLocalReferenceHair(actor.style);
  // The gallery stores an explicit source slot; the older menu still has its eight slots.
  const slotOverride = exact ? requested : (octoling ? octoSlots : inkSlots)[actor.style.hair];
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
