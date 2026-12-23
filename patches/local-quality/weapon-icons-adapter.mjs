// Build-only: the flat picture of each weapon class, used on the home tile, the class tabs, the HUD,
// the lobby, the splat feed and the results. INKWAVE drawings.
//
// Every icon is one dark silhouette with a white cut line around it, so it reads on dark sheets and on
// team ink alike, with the parts laid on top and a gap of the silhouette left between them. The ink
// part is currentColor with its own light and shade.
import { adaptSquidArt } from './squid-art.mjs';

const K = '#15121c', METAL = '#dfe4ee', STEEL = '#98a1b8', GRIP = '#544e6b';
const p = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
const ink = d => p(d, 'currentColor'), lit = d => `<path d="${d}" fill="#fff" fill-opacity=".62"/>`, shade = d => `<path d="${d}" fill="${K}" fill-opacity=".3"/>`;
const icon = (turn, silhouette, parts, lines = []) => {
  const under = (color, grow) => `<g fill="${color}" stroke="${color}" stroke-width="${grow}" stroke-linejoin="round" stroke-linecap="round"><path d="${silhouette}"/>${lines.map(([d, w]) => `<path d="${d}" fill="none" stroke-width="${w + grow}"/>`).join('')}</g>`;
  return `<svg class="iw-ico iw-wico" viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(32 32) scale(.9) rotate(${turn}) translate(-32 -32)">${under('#fff', 5.6)}${under(K, 1.6)}${parts.join('')}</g></svg>`;
};

// one short pistol, its slide starting at (x, y): dark outline, then the parts on it
const pistol = (x, y) => `M${x + 9.600} ${y + 5.600}V${y + 3}q0-3.200 3.400-3.200h8q3.400 0 3.400 3.200v2.600zM${x + 1} ${y + 4}h30l1.600-1.600h6.400v13h-6.400L${x + 31} ${y + 15.200}H${x + 1}zM${x + 4.200} ${y + 14.400}h16.400l-3 6.200h-3.800L${x + 9.400} ${y + 30.600}H${x - .4}z`;
const pistolParts = (x, y) => {
  const at = body => `<g transform="translate(${x} ${y})">${body}</g>`;
  return [at(ink('M11.400 5.600V4.200q0-2.600 2.800-2.600h5.600q2.800 0 2.800 2.600v1.400z') + ink('M2.600 5.600h27v7.800h-27z') + lit('M4.200 6.800h24v1.800h-24z') + shade('M2.600 11.200h27v2.200h-27z')
    + p('M31.600 5.400l1.600-1.200h4.400v9.400h-4.400l-1.600-1.200z', METAL) + p('M35.600 4.200h2v9.400h-2z', STEEL) + p('M5.600 16h6.800L8 28.800H1.600z', GRIP) + p('M15.200 16h4l-1.600 2.800h-3.200z', STEEL))];
};

export const WEAPON_CLASS_ICONS = {
  // squat body, tank on top, square muzzle
  shooter: icon(-16, 'M5 26l8-3V12q0-5 5-5h12q5 0 5 5v10h9l3-3h10v20H47l-3-3h-6l-5 6h-5l-3 13q-.6 3-4 3h-8q-3.4 0-2.6-3.4L15 38H5z', [
    ink('M16 21v-8q0-3.4 3.4-3.4h9.2Q32 9.6 32 13v8z'), lit('M18.6 12.400h3v7h-3z'), shade('M16 17.500h16V21H16z'),
    ink('M8 27.600l8-3.200h27v9.400H8z'), lit('M10.5 27.400l6-2.400H41v2H16z'), shade('M8 31h35v2.800H8z'),
    p('M45.6 24l2.6-2.600h6.400v15h-6.400l-2.6-2.400z', METAL), p('M51.8 21.400h2.800v15h-2.800z', STEEL),
    p('M18 36.400h9.600l-4 17.400H14z', GRIP), p('M30 36.400h5l-3.6 3.800h-2.200z', STEEL)]),
  // wide drum on a frame, handle swept back
  roller: icon(-10, 'M7 35q0-3 3-3h8v-6q0-3 3-3h7L44 5q2-3 5-1l3 2q3 2 1 5L38 23h5q3 0 3 3v6h8q3 0 3 3v18q0 3-3 3H10q-3 0-3-3z', [
    p('M31.5 24.500L45.5 6.500q1-1.3 2.5-.3l2 1.400q1.4 1 .4 2.400L37.6 24.500z', GRIP), p('M43 9.800l2.5-3.300q1-1.3 2.5-.3l2 1.400q1.4 1 .4 2.400l-2.2 3z', METAL),
    p('M20.6 31.500v-4q0-2 2-2h18.800q2 0 2 2v4h-3.400v-2.600H24v2.600z', STEEL),
    ink('M14 34.600h36v18.800H14z'), lit('M14 37.200h36v3.400H14z'), shade('M14 48h36v5.400H14z'), shade('M22 40.600h2.600V48H22zM31 40.600h2.600V48H31zM40 40.600h2.600V48H40z'),
    p('M9.4 36q0-1.4 1.4-1.400h1.400v18.800h-1.400q-1.4 0-1.4-1.400zM51.8 34.600h1.400q1.4 0 1.4 1.400v16q0 1.4-1.4 1.400h-1.400z', METAL)]),
  // long barrel, scope, shoulder stock
  charger: icon(-28, 'M1 30l13-4h5v-3h2q-2-2-2-4t3-3h16q3 0 3 3t-3 4h-4v3h7l2 2h20v9H43l-2 2H30l-3 10q-1 2-3 2h-5q-3 0-2-3l2-9h-5L4 45q-3 1-3-2z', [
    p('M3.4 32l11-3.400v6.800L5 41.600q-1.6.8-1.6-.8z', GRIP), ink('M16.6 28.400H40v8.200H16.600z'), lit('M18.4 29.400h20v1.800h-20z'), shade('M16.6 34H40v2.600H16.600z'),
    p('M42.4 30.200h16.400v4.600H42.400z', METAL), p('M42.4 32.800h16.400v2H42.400z', STEEL), ink('M46 29.400h3v6.200h-3zM51.6 29.400h3v6.200h-3z'),
    p('M23 18.400h14.500q1.4 0 1.4 1.400t-1.4 1.400H23q-1.4 0-1.4-1.400t1.4-1.400z', METAL), p('M27 22.600h7v3.600h-7z', STEEL), p('M21.4 38.600H27l-2.8 9h-4.800z', GRIP)]),
  // round chamber and a flared bell
  blaster: icon(-14, 'M4 27q0-3 3-3h3V15q0-6 6-6h12q6 0 6 6v3h4l4-3h3q0-5 5-5h5q5 0 5 5v27q0 5-5 5h-5q-5 0-5-5h-3l-4-3h-3l-3 4h-6l-4 13q-1 3-4 3H9q-4 0-3-4l4-14H7q-3 0-3-3z', [
    ink('M13 22.600V16q0-4 4-4h10q4 0 4 4v6.600z'), lit('M16 15.400q.4-1.200 1.800-1.200h2.400v7h-4.200z'), shade('M13 19.400h18v3.200H13z'),
    p('M7 27h34.600l3.400-3v14.600l-3.400-2.600H7z', METAL), p('M7 32.600h34.600L45 35v3.600L41.600 36H7z', STEEL), ink('M12 27h15v9H12z'), shade('M12 32.600h15V36H12z'),
    ink('M48 17q0-3 3-3h3.600q3 0 3 3v24.400q0 3-3 3H51q-3 0-3-3z'), lit('M50.400 17.400q0-1.400 1.400-1.400h1.200v12h-2.600z'), shade('M48 35h9.600v6.400q0 3-3 3H51q-3 0-3-3z'),
    p('M13.4 39h8.200l-4.200 14.200h-8z', GRIP), p('M25 39h5l-2.6 3.400h-3.400z', STEEL)]),
  // the pair: the same pistol twice, one ahead of the other
  dualies: icon(-12, pistol(4, 3) + pistol(24, 28), [...pistolParts(4, 3), ...pistolParts(24, 28)]),
  // tipped bucket, ink leaving over the rim
  slosher: icon(12, 'M7 22Q6 14 14 13q9-1 15-7 7-5 15-1 6 3 12 0 4-1 3 3-2 8-9 11l-1 8-4 27q-.6 4-4 4H20q-3.4 0-4-4L12 27Q8 26 7 22z', [
    p('M14.8 27.600h31l-3.6 25.600q-.3 2-2.4 2H21q-2 0-2.4-2z', METAL), shade('M38 27.600h7.800l-3.6 25.600q-.3 2-2.4 2H35z'), ink('M15.8 33.800h29.200l-1.2 9H17.200z'), lit('M20 33.800h4l1 9h-4z'),
    ink('M9.6 21q-.4-4.6 5-5.4 9.4-1.4 16-7.4 5.6-4 12-.8 6.4 3 12 1-2.6 6-9 8.2-5 1.6-5.4 6.6 0 2-2 2H14q-3.8-.2-4.4-4.200z'), lit('M14 18q9-1.4 15-6.4 5-4 10-1.6-5.6 0-9.4 4Q23 20 14 20.600z')]),
  // six barrels, drum tank, two grips
  splatling: icon(-16, 'M4 25q0-3 3-3h6v-7q0-9 10-9t10 9v7h6l3-3h15q4 0 4 4v13q0 4-4 4H42l-3-3h-2l1 10q0 3-3 3h-3q-3 0-3-3l-1-10h-2l-4 14q-1 3-4 3h-6q-3 0-2-3l4-14H7q-3 0-3-3z', [
    ink('M15.8 21v-6q0-6.2 7.2-6.200T30.2 15v6z'), lit('M18.4 14q.6-3 3.4-3.200v8.200h-3.400z'), shade('M15.8 17.600h14.400V21H15.800z'),
    ink('M6.6 24.600h31v9.600h-31z'), lit('M8.6 26h28v2.200h-28z'), shade('M6.6 31.400h31v2.800h-31z'),
    p('M40 22.600l2.6-1.400H58v3.400H40zM40 26.400h18v3.400H40zM40 31.600h18V35H42.600L40 33.600z', METAL), p('M46 21.200h3V35h-3zM54.6 21.200h3.400V35h-3.400z', STEEL),
    p('M15.6 36.800h6.800l-4 14.400H12zM31 36.800h3.800l1 9.600h-3.600z', GRIP)]),
  // broad brush, bristles heavy with ink
  brush: icon(0, 'M57 3q4 1 4 5L40 34l-2 4q1 12-10 19-9 5-24 4 4-4 4-11 1-16 18-20l3-2L52 4q2-2 5-1z', [
    p('M53.8 6.400q1.6-1.4 3.4-.6 1.4 1 .6 2.600L38.6 30.800l-6-5.200z', GRIP), p('M50.6 9.600l3.2-3.200q1.6-1.4 3.4-.6 1.4 1 .6 2.600l-2.8 3.400z', METAL), p('M31 27.200l6 5.2-2.6 4-7.4-6.600z', STEEL),
    ink('M25.4 31.800l8 6.800q1.2 10.2-7 15.6-7 4.2-17 4.4 2-4 2.2-9 1-15 13.8-17.800z'), lit('M24 35.400q-8.6 3-9.6 13.6-.6 2 1.4 1.400Q16.6 40 25.8 37z'), shade('M33.4 38.600q1.2 10.2-7 15.6-7 4.2-17 4.400l1.4-3.600Q26 54 30 36z')]),
  // canopy forward, struts and grip behind
  brella: icon(18, 'M32 2q2.6 0 3 3Q58 8 61 31q-4 4-9 1-5 4-10 1-3 2-6 2v16q0 11-10 11-9 0-9-9 0-3 3-3h3q3 0 3 3 0 2 1.5 2t1.5-3V35q-3 0-6-2-5 3-10-1-5 3-10-1Q7 8 29 5q.4-3 3-3z', [
    ink('M32 7.600Q9.6 9 5.8 29.400q3 1.6 6.2-1.4 5 4.4 10 .8 5 3.6 10 1.2 5 2.4 10-1.2 5 3.6 10-.8 3.2 3 6.2 1.400Q54.4 9 32 7.600z'),
    lit('M28 9.600Q13 13.6 9.6 25.600q-.4 1.6 1.2 1Q14.6 15 28.6 11z'), shade('M37 9.600Q46 18 45.6 29.600q3 1 6.4-1.6 3.2 3 6.2 1.400Q55.4 13 37 9.600z'), shade('M31 8h2v21.600h-2z'),
    p('M30.6 33.600h3V51q0 8.4-7.6 8.4-6.4 0-6.4-6.4 0-.8.8-.8h1.800q.8 0 .8.8 0 3.6 3 3.6 4.6 0 4.6-5.600z', METAL)]),
  // drawn bow with an ink-tipped arrow on the string
  stringer: icon(-30, 'M46 22.500l13 .3L64 32l-5 9.2-13 .3 4-9.500zM27 24h9v16h-9z', [
    `<path d="M22 7.500L6 32l16 24.5" fill="none" stroke="${METAL}" stroke-width="1.8" stroke-linejoin="round"/>`,
    p('M7 30.400h42v3.200H7z', METAL), p('M7 32.400h42v1.200H7z', STEEL),
    `<path d="M20.5 5Q40 14 32.5 32 40 50 20.5 59" fill="none" stroke="currentColor" stroke-width="5.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<path d="M32.5 34Q39 50 20.5 59" fill="none" stroke="${K}" stroke-opacity=".3" stroke-width="5.8" stroke-linecap="round"/><path d="M21.5 4.600Q36.5 12 33.8 23" fill="none" stroke="#fff" stroke-opacity=".62" stroke-width="1.9" stroke-linecap="round"/>`,
    p('M28.4 25.400h6.400v13.200h-6.400z', GRIP), ink('M48.6 24.800l9.2.2 3.8 7-3.8 7-9.2.2 3-7.200z'), lit('M51.2 26.200l5.8.2 2.6 4.600h-6.400z')],
  [['M20.5 5Q40 14 32.5 32 40 50 20.5 59', 7.8], ['M22 7.500L6 32l16 24.5', 3], ['M7 32h44', 5]]),
  // wide blade, tank in the guard
  splatana: icon(0, 'M59 3q2.6 0 2 3-3 17-15 28L31 47l2 4q1 3-1 5t-4 0l-5-4-9 9q-2 2-4 0l-6-6q-2-2 0-4l9-9-4-5q-2-2 0-4t5-1l4 1L30 18Q41 6 59 3z', [
    ink('M57.6 6.400Q42 9.4 32.4 20L21.6 34.600l8 8L44 31.800Q54.6 22 57.6 6.400z'), lit('M57.6 6.400Q42 9.4 32.4 20L21.6 34.600l2.4 2.400L36 22.600Q45 12 57.6 6.400z'), shade('M57.6 6.400Q54.6 22 44 31.800L29.6 42.600l-2-2L42 29q10-9 15.6-22.600z'),
    p('M12.6 34.800q1-1 2.4-.6l5 2 7.8 7.8 2.4 5q.6 1.4-.4 2.400t-2.2 0l-15-14.200q-1-1.4 0-2.400z', METAL), p('M14.8 44.600l4.6 4.6-7.4 7.4-4.6-4.600z', GRIP), p('M8.8 50.600l4.6 4.6-1.4 1.4-4.6-4.600z', STEEL)]),
};

const once = (code, before, after) => {
  if (code.split(before).length !== 2) throw new Error('Weapon class icon anchor changed: ' + before);
  return code.replace(before, () => after);
};

/** Replaces the class pictures in ui-icons.js; the class lookup itself is left alone. */
export function adaptWeaponIcons(rel, code) {
  if (rel !== 'src/ui/ui-icons.js') return code;
  code = adaptSquidArt(code);
  return once(code, 'export const weaponIcon = (idOrKind) =>',
    '// weapon class pictures (weapon-icons-adapter)\nObject.assign(WEAPON_ICONS, ' + JSON.stringify(WEAPON_CLASS_ICONS) + ');\nexport const weaponIcon = (idOrKind) =>');
}
