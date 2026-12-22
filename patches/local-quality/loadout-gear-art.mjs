import { HATS, OUTFITS } from '../../src/game/character-style.js';
import { outfitIcon } from '../../src/ui/menu-art.js';

// Original 2D catalogue drawings; no portrait or live character rendering.
const silhouettes = {
  none: '<circle cx="32" cy="25" r="17" fill="none"/><path d="M20 37l24-24" fill="none"/>',
  cap: '<path d="M10 29c0-17 21-24 33-13l4 13z"/><path d="M26 29h28l8 7-36-1z" fill="#f0ede0"/>',
  beanie: '<path d="M12 36V22c0-19 40-19 40 0v14z"/><rect x="9" y="29" width="46" height="10" rx="3" fill="#f0ede0"/>',
  bucket: '<path d="M17 8h30l6 26H11z"/><path d="M11 29h42l9 14H2z" fill="#f0ede0"/>',
  'armor-helmet-replica': '<path d="M9 33V21L19 7h26l10 14v12l-9 9-4-12H22l-4 12z"/><path d="M19 19h26v10H19z" fill="#f0ede0"/>',
  'two-line-mesh': '<path d="M9 30C10 7 41 5 47 30z"/><path d="M18 17l4 12M26 14l4 15M24 30h30l7 7H24z" fill="none" stroke="#f0ede0"/>',
  'camo-headphones-suiton': '<path d="M10 29V21C10-1 54-1 54 21v8" fill="none" stroke-width="7"/><rect x="4" y="24" width="15" height="20" rx="5"/><rect x="45" y="24" width="15" height="20" rx="5"/>',
  'ink-black-flap-cap': '<path d="M12 28c0-19 39-24 40 0l3 17-14-2-2-15H25l-2 15H9z"/><path d="M28 27h29l5 7H28z" fill="#f0ede0"/>',
  'goldfish-mask': '<path d="M5 24l7-12 8 9 12-4 12 4 8-9 7 12-10 16-17 6-17-6z"/><circle cx="21" cy="30" r="6" fill="#f0ede0"/><circle cx="43" cy="30" r="6" fill="#f0ede0"/>',
  'samurai-helmet': '<path d="M8 18l6 13V18L23 8 32 20 41 8l9 10v13l6-13 5 20-15 8-5-14H23l-5 14L3 38z"/><path d="M20 22h24v7H20z" fill="#f0ede0"/>',
  'face-goggles': '<path d="M4 21h56l-5 17H9z"/><rect x="10" y="22" width="19" height="12" rx="5" fill="#f0ede0"/><rect x="35" y="22" width="19" height="12" rx="5" fill="#f0ede0"/>',
  'thief-hook': '<path d="M6 34l10-9 3-16 10 7h8l11-7 3 16 7 9-13 8H19z"/><path d="M34 14c6 0 8-8 8-8" fill="none" stroke="#f0ede0"/>',
};
export function gearArt(category, index) {
  if (category === 'clothes') return outfitIcon(OUTFITS[index]);
  if (category === 'shoes') {
    const o = OUTFITS[index];
    return `<svg viewBox="0 0 64 50" aria-hidden="true" stroke="#151819" stroke-width="2.5" stroke-linejoin="round"><path d="M9 9h15l6 16 20 5c5 1 9 6 9 11H7c-3-8-2-21 2-32Z" fill="${o.shoe}"/><path d="M7 39h52v6H7z" fill="${o.sole}"/><path d="m28 22-5 3m10 0-5 3m10 0-5 3" stroke="var(--a)" fill="none"/></svg>`;
  }
  return `<svg viewBox="0 0 64 50" aria-hidden="true" fill="#343740" stroke="#151819" stroke-width="2.5" stroke-linejoin="round">${silhouettes[HATS[index]] || silhouettes.none}</svg>`;
}
