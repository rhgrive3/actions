// INKWAVE original ability pictograms. The official card icon layout informed
// the compact disk format, not the artwork. These paths are independently
// authored. No Nintendo image, character silhouette asset, external URL,
// font glyph, or text node is embedded. Public UI icon assets contain weapon
// art and a generic settings cog, but not the individual ability IDs.
//
// The full accessible name belongs to the surrounding slot/card button.
// This decorative SVG is static markup and unknown IDs return empty string,
// allowing the caller to keep its existing text fallback.
const C = Object.freeze({
  ink:'#f7e76a', move:'#fa86c5', special:'#b3f16f', fixed:'#6be4df',
  light:'#fff9e9', dark:'#18171e', warn:'#ff9f73',
});
const path = (d, color=C.light, stroke='none', width=1.2) =>
  `<path d="${d}" fill="${color}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const line = (d, color=C.light, width=2.5) => path(d, 'none', color, width);
const circle = (cx,cy,r,color=C.light,stroke='none',width=1.2) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="${stroke}" stroke-width="${width}"/>`;
const round = (x,y,w,h,r,color=C.light,stroke='none',width=1.2) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}" stroke="${stroke}" stroke-width="${width}"/>`;
const drop = color => path('M16 3C13 8 8.5 13.5 8.5 19a7.5 7.5 0 1 0 15 0C23.5 13.5 19 8 16 3Z',color);
const bolt = (color=C.light) => path('M17 2 6 17h9l-1 13 12-17h-9l0-11Z',color);
const bomb = (color=C.ink) => path('M13 7h6l2 3 7 16H4l7-16 2-3Z',color,C.dark,1.4)
  +line('M16 3v4',C.light,2.4)+line('M9 22h14',C.dark,2);
const shield = (color=C.fixed) => path('M16 3 27 8v9c0 5-4 9-11 13C9 26 5 22 5 17V8Z',color,C.light,1.3);
const clock = (color=C.move) => circle(16,16,12,color,C.light,1.5)
  +circle(16,16,8.7,C.dark)+line('M16 9v7l5 3',C.light,2.3);
const arrowUp = color => path('M16 3l8 9h-5v9h-6v-9H8l8-9Z',color);
const arrowDown = color => path('M13 2h6v9h5l-8 9-8-9h5Z',color);
const comet = color => path('m16 3 3.5 8 8.5.8-6.5 5.8 2 8.4-7.5-4.5-7.5 4.5 2-8.4L4 11.8l8.5-.8L16 3Z',color);
const runner = () => circle(19,5.7,3.8,C.move)
  +line('m18 11-7 6 5 3-4 8M18 11l5 6h5m-12 3 9 6M8 11l6 2',C.move,3.8);
const squid = (color=C.move) => path('M16 3C11 3 7 8 7 13v6l-3 7 6-2 3 4 3-5 3 5 3-4 6 2-3-7v-6C25 8 21 3 16 3Z',color)
  +circle(12.4,13,2.1,C.dark)+circle(19.6,13,2.1,C.dark);
const eye = color => path('M3 16c4-6 8-9 13-9s9 3 13 9c-4 6-8 9-13 9S7 22 3 16Z',color)
  +circle(16,16,5,C.dark)+circle(17.5,14.4,1.5,C.light);
const small = (art, tr) => `<g transform="${tr}">${art}</g>`;
const tank = color => round(5,5,20,22,5,color,C.dark,1.5)
  +round(10,1,10,5,1,C.light)+round(8,8,14,15,3,C.dark)+path('M8 16h14v4a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3Z',color);
const crosshair = color => line('M16 2v6m0 16v6M2 16h6m16 0h6',color,2.6)
  + circle(16,16,10,'none',color,2.2);
const chevrons = color => line('m2 12 5 4-5 4m5-8 5 4-5 4',color,2.5);
const GROUP = {
  none: line('M8 16h16','#e4e2e5',3.3),
  // Main ink efficiency uses an ink reservoir plus a stylized main-weapon
  // grip/nose symbol. Sub ink efficiency uses the distinct triangular device.
  inkSaverMain: path('M3 8h19v6h-5l-4 6H9l2-6H3Z',C.ink,C.dark,1.5)
    + round(3,6,5,10,1.5,C.light)+small(drop(C.ink),'translate(13 12) scale(.65)')
    +small(arrowDown(C.light),'translate(0 14) scale(.57)'),
  inkSaverSub: small(bomb(C.ink),'translate(-1 0) scale(.88)')
    +small(drop(C.light),'translate(15 15) scale(.52)')+small(arrowDown(C.ink),'translate(20 1) scale(.48)'),
  inkRecovery: small(tank(C.ink),'translate(3 4) scale(.8)')
    +line('M23 8a11 11 0 0 1 3 16',C.light,2.6)+path('m25 28 4-8-8 4Z',C.light),
  inkResistance: shield(C.ink)+small(drop(C.dark),'translate(7 6) scale(.57)')+line('M11.5 20.5 21 11',C.light,2.2),
  actionIntensify: comet(C.move)+line('M16 1v4M2 4l5 5m23-5-5 5M4 23l4-4m20 4-4-4',C.light,1.9)+circle(16,15,3,C.dark),
  runSpeed: runner()+line('M2 8h6M1 15h6M3 23h5',C.light,2.2),
  swimSpeed: small(squid(C.move),'translate(6 0) scale(.88)')+line('M2 8h5M2 14h3M2 20h4',C.light,2.2),
  specialCharge: round(4,9,23,15,3,C.special)+round(27,13,3,7,1,C.light)
    +round(7,12,17,9,1.5,C.dark)+round(9,14,7,5,1,C.special)
    +small(bolt(C.light),'translate(11 -1) scale(.63)'),
  specialPower: comet(C.special)+small(bolt(C.dark),'translate(6 4) scale(.61)')
    +line('M29 5v6m-3-3h6M4 23v6m-3-3h6',C.light,1.7),
  specialSaver: shield(C.special)+small(bolt(C.dark),'translate(6 6) scale(.62)')
    +path('M10 24h12v3H10Z',C.light),
  quickRespawn: clock(C.move)+line('M5 6a12 12 0 0 1 19-1',C.light,2.3)
    +path('m23 1 5 6-8 2Z',C.light)+circle(8,25,3,C.warn,C.dark,1.2),
  quickSuperJump: small(clock(C.move),'translate(0 12) scale(.59)')
    +path('M22 2l8 10h-5v14h-6V12h-5l8-10Z',C.move)
    +line('M13 7 9 14m4-2-4 6',C.light,2),
  subResistance: shield(C.ink)+small(bomb(C.dark),'translate(6.3 7) scale(.6)'),
  subPower: small(bomb(C.ink),'translate(0 4) scale(.8)')
    +small(arrowUp(C.light),'translate(15 -1) scale(.67)')+line('M26 24v5M23.5 26.5h5',C.ink,2),
  // Unique primary abilities are not generic stat boosters. Distinct glyph
  // silhouettes communicate tracking, exclusivity or the qualifying event.
  haunt: small(eye(C.fixed),'translate(1 8) scale(.9)')
    +line('M4 13V5h8m8 0h8v8',C.light,2.7)+circle(16,22,2.2,C.warn),
  thermalInk: crosshair(C.fixed)+path('M16 7c-2.5 4-5 6.5-5 10a5 5 0 1 0 10 0c0-3.5-2.5-6-5-10Z',C.warn)
    +line('M12 19q4 2 8 0',C.light,1.5),
  respawnPunisher: clock(C.fixed)+path('M16 5c-5 0-9 4-9 9 0 4 3 6 5 6v4h8v-4c2 0 5-2 5-6 0-5-4-9-9-9Z',C.warn,C.dark,1.4)
    +circle(12.5,13,2,C.dark)+circle(19.5,13,2,C.dark)+line('M13 21h6',C.dark,1.4),
  abilityDoubler: path('M4 4h11l3 5-3 5H4l-3-5Z',C.fixed,C.light,1.2)
    +path('M17 18h11l3 5-3 5H17l-3-5Z',C.fixed,C.light,1.2)
    +path('m23 4 1.4 3.8L28 9l-3.6 1.2L23 14l-1.4-3.8L18 9l3.6-1.2Z',C.light)
    +path('m8 18 1.4 3.8L13 23l-3.6 1.2L8 28l-1.4-3.8L3 23l3.6-1.2Z',C.light),
  objectShredder: path('m5 9 12-6 11 6v15l-11 6-12-6Z',C.fixed,C.light,1.4)
    +line('m5 9 12 7 11-7m-11 7v14',C.dark,1.5)
    +path('m20 7-8 9h6l-5 12 12-14h-7l4-7Z',C.warn,C.dark,1.1),
  ninjaSquid: squid(C.fixed)+path('M7 12q9 4 18 0v6l-7 2-2-3-2 3-7-2Z',C.dark)
    +line('M10 16h3m6 0h3',C.light,1.6),
  tenacity: circle(7,7,3,C.fixed)+path('M3 12h8v10H3Z',C.fixed)
    +circle(18,6,2.4,C.light)+circle(25,6,2.4,C.light)+circle(21.5,14,2.4,C.light)
    +path('M15 9h6v5h-6Zm7 0h6v5h-6Zm-3.5 8h6v5h-6Z',C.light)
    +path('M3 25h26v4H3Z',C.dark,C.light,1.2)+path('M4.5 25.8H19v2.4H4.5Z',C.fixed),
  lastDitchEffort: clock(C.fixed)+path('M16 6v10l7 6a10 10 0 0 0-7-16Z',C.warn)
    +line('M16 16 23 22',C.light,2)+path('m26 2 4 5-6 2Z',C.light),
  comeback: line('M6 15a10 10 0 1 1 5 12',C.fixed,4)
    +path('M2 7 3 19l12-3-8-2Z',C.fixed)
    +circle(17,11,3,C.light)+path('M13 16h8l2 10H11Z',C.light),
  openingGambit: line('M10 3v22M3 27h15',C.light,2.8)
    +path('M11 4h17l-4 6 4 6H11Z',C.fixed,C.dark,1.2)
    +line('M18 23h10m-7 5h8',C.fixed,2.5),
  stealthJump: small(eye(C.fixed),'translate(3 12) scale(.8)')
    +line('M3 29 29 3',C.dark,5)+line('M3 29 29 3',C.light,2.2)
    +path('M17 1 23 8h-4v5h-4V8h-4Z',C.fixed),
  dropRoller: line('M4 20a11 11 0 1 1 14 8',C.fixed,3.5)
    +path('m23 25-9 5 3-9Z',C.fixed)+circle(13.5,11,3.6,C.light)
    +line('m16 14 6 3-3 5-6-1m0-6-4 4 4 2',C.light,2.9),
};
Object.freeze(GROUP);

/** Trusted static SVG markup. The ID never reaches output unescaped; it is
 * strictly a lookup key. Unknown IDs intentionally return no artwork. */
export function gearAbilityIcon(id) {
  if (typeof id !== 'string' || !Object.hasOwn(GROUP,id)) return '';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="s3-gear-ability-icon" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">${GROUP[id]}</svg>`;
}
/** Install the trusted vector icon in the real DOM, preserving the caller's
 * old marker for minimal DOM fixtures or unknown identifiers. The fallback
 * is always plain text, never interpolated into innerHTML. */
export function renderGearAbilityIcon(span, id, fallback = '') {
  const markup = gearAbilityIcon(id);
  if (markup && typeof span?.ownerDocument?.createElementNS === 'function' && 'innerHTML' in span) {
    span.innerHTML = markup;
    return true;
  }
  if (span) span.textContent = String(fallback ?? '');
  return false;
}
export const GEAR_ABILITY_ICON_IDS = Object.freeze(Object.keys(GROUP));
