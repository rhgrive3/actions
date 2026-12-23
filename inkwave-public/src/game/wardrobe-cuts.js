// The cut (silhouette) of each outfit in character-style.js OUTFITS, same order. Pure data: the 3D builder
// (character-wardrobe.js) and the 2D gear drawings (menu-art.js) both read it, so they never disagree.
//
//   shoe    court · slip · runner · hi · boot (character-outfit.js SHOES)
//   hem     { drop, wide, band } metres the hem hangs lower, width factor, ribbed blouson band
//   sleeve  null = short tee sleeve · { end, cuff } one-piece sleeve ending at `end` (0 shoulder … 1 wrist)
//   under   { end } a fitted under-layer sleeve showing below the short one
//   collar  null = crew rib · 'camp' · 'stand' · 'hood'
//   front   null · 'buttons' · 'zip'; pockets: patch pockets with flaps
//   legs    'short' turned-up shorts · 'bike' close-fitting shorts · 'long' to the knee · 'cargo'
//   tights  how far a fitted base layer reaches below the shorts (0 none … 1 ankle)
//   sock    height of the sock top (metres above the ground)
export const WARDROBE_CUTS = [
  { shoe: 'court', hem: { drop: 0.012, wide: 0.06 }, legs: 'bike' },                                                     // Basic Ringer
  { shoe: 'slip', hem: { drop: 0.03, wide: 0.1 }, collar: 'camp', front: 'buttons', legs: 'short' },                     // Night Pinstripe
  { shoe: 'runner', hem: { drop: 0.01, wide: 0.05 }, sleeve: { end: 0.72 }, legs: 'bike', tights: 0.5 },                 // Raglan Runner
  { shoe: 'hi', hem: { drop: 0.016, wide: 0.07 }, under: { end: 0.955 }, legs: 'short', sock: 0.25 },                    // Chevron Tee
  { shoe: 'slip', hem: { drop: 0.004, wide: 0.035 }, sleeve: { end: 0.9 }, legs: 'bike' },                               // Breton Stripe
  { shoe: 'boot', hem: { drop: 0.052, wide: 0.13 }, sleeve: { end: 0.44, loose: 0.011 }, legs: 'bike', tights: 0.42, sock: 0.236 }, // Splatter Tee
  { shoe: 'boot', hem: { drop: 0.034, wide: 0.12 }, sleeve: { end: 0.94, loose: 0.005 }, collar: 'hood', front: 'zip', pockets: true, legs: 'cargo', sock: 0.236 }, // Splat Camo
  { shoe: 'court', hem: { drop: 0.04, wide: 0.1 }, sleeve: { end: 0.4, loose: 0.009 }, legs: 'short' },                  // Dip-Dye Tee
  { shoe: 'hi', hem: { drop: 0.034, wide: 0.1 }, legs: 'long', sock: 0.262 },                                            // Pro Jersey
  { shoe: 'runner', hem: { drop: 0.004, wide: 0.075, band: true }, sleeve: { end: 0.955, loose: 0.004 }, collar: 'stand', legs: 'bike', tights: 0.78 }, // Track Top
];
export const wardrobeCut = (outfit) => WARDROBE_CUTS[(((outfit | 0) % WARDROBE_CUTS.length) + WARDROBE_CUTS.length) % WARDROBE_CUTS.length];
