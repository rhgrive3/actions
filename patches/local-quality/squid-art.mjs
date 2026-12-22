// Build-only: the flat squid of the menus, HUD, splashtags, roster and touch swim button (64 box).
//
// INKWAVE drawing, laid out from orthographic views of the game's own swim-form model: a pointed cone of a
// mantle whose lower corners are the fins, a barrel body, one dark band joining both eyes, two long arms
// ending in darker leaf-shaped clubs and four short legs between them. The landing marker on the floor
// (squid-spawn-presentation.mjs) uses the same outline. The roster badge keeps a broad, straight body
// because the class picture of the weapon sits on it.
const K = '#15121c';
export const SQUID_BODY = 'M32 2C33.9 2 35.2 3.2 36.6 4.9C43.4 13 52 20.6 58.4 29.6C60.6 32.9 58.9 36.4 55.2 36.3C52.4 36.2 49.8 35.6 47.2 35.4C47.6 38 47.4 40.8 46.8 43.2C47.4 45.4 48.8 47 50.4 48.6C54.6 52 55.8 56.6 53.3 61.2C52.7 62.3 51.5 62.4 50.6 61.6C46.6 58.2 44.4 54.4 44.6 50.2C43.9 49.2 43.4 48.4 42.8 47.8C43.6 51.4 43.2 54.2 41.4 56.2C39.6 57.6 37.6 55.4 37.3 51.2C37.3 55 36.6 57.6 34.9 58.6C33.2 59.2 32.2 56.2 32 52.4C31.8 56.2 30.8 59.2 29.1 58.6C27.4 57.6 26.7 55 26.7 51.2C26.4 55.4 24.4 57.6 22.6 56.2C20.8 54.2 20.4 51.4 21.2 47.8C20.6 48.4 20.1 49.2 19.4 50.2C19.6 54.4 17.4 58.2 13.4 61.6C12.5 62.4 11.3 62.3 10.7 61.2C8.2 56.6 9.4 52 13.6 48.6C15.2 47 16.6 45.4 17.2 43.2C16.6 40.8 16.4 38 16.8 35.4C14.2 35.6 11.6 36.2 8.8 36.3C5.1 36.4 3.4 32.9 5.6 29.6C12 20.6 20.6 13 27.4 4.9C28.8 3.2 30.1 2 32 2Z';
export const SQUID_BADGE = 'M32 1.2C34 1.2 35.4 2.4 36.9 4.2C44.2 12.8 54.2 19.6 60.8 27.6C63.4 31 61.4 34.6 57.6 34.4C56.2 34.3 55 34.1 53.8 34.2C54.3 40 54 46 53.8 50C55.6 54.4 54.6 59.4 51.2 62C48.2 63.2 45 59.8 43.8 55.4C43.7 59.2 42.2 62 39.4 62.8C35.8 63.4 33 60 32 56C31 60 28.2 63.4 24.6 62.8C21.8 62 20.3 59.2 20.2 55.4C19 59.8 15.8 63.2 12.8 62C9.4 59.4 8.4 54.4 10.2 50C10 46 9.7 40 10.2 34.2C9 34.1 7.8 34.3 6.4 34.4C2.6 34.6 0.6 31 3.2 27.6C9.8 19.6 19.8 12.8 27.1 4.2C28.6 2.4 30 1.2 32 1.2Z';
/** Shade, light, club tips and eyes, laid over the outlined body. */
export const SQUID_DETAIL = '<path d="M32 2C33.9 2 35.2 3.2 36.6 4.9C43.4 13 52 20.6 58.4 29.6C60.6 32.9 58.9 36.4 55.2 36.3C52.4 36.2 49.8 35.6 47.2 35.4C47.4 27 42.6 21.6 38.8 15.8C36 11.4 33.6 6.8 32 2Z" fill="#15121c" fill-opacity=".17"/><path d="M16.8 35.4C14.2 35.6 11.6 36.2 8.8 36.3C6.4 36.4 4.8 34.9 4.7 32.9C9.2 33.4 14 31.6 18.6 28.6C17.4 30.8 16.8 33 16.8 35.4Z" fill="#15121c" fill-opacity=".17"/><path d="M50.4 48.6C54.6 52 55.8 56.6 53.3 61.2C52.7 62.3 51.5 62.4 50.6 61.6C46.6 58.2 44.4 54.4 44.6 50.2C46.6 51.6 49 51 50.4 48.6ZM13.6 48.6C9.4 52 8.2 56.6 10.7 61.2C11.3 62.3 12.5 62.4 13.4 61.6C17.4 58.2 19.6 54.4 19.4 50.2C17.4 51.6 15 51 13.6 48.6Z" fill="#15121c" fill-opacity=".4"/><path d="M46.8 43.2C46.2 45.6 44.8 47 42.8 47.8C36 50.4 28 50.4 21.2 47.8C19.2 47 17.8 45.6 17.2 43.2C21.4 46.6 26.6 48 32 48C37.4 48 42.6 46.6 46.8 43.2Z" fill="#15121c" fill-opacity=".17"/><path d="M22.6 18.6C25.8 15 28 12 30 8.4" stroke="#fff" stroke-opacity=".85" stroke-width="2.6" fill="none" stroke-linecap="round"/><circle cx="19" cy="22.4" r="1.45" fill="#fff" fill-opacity=".85"/><g class="iw-squid-eyes"><path d="M32 31.6C34 29.4 37 28.4 40 28.8C44.6 29.4 47.4 32.6 47.2 36.8C47 41.8 43 45.2 38.4 45C35.8 44.9 33.6 44.2 32 43.4C30.4 44.2 28.2 44.9 25.6 45C21 45.2 17 41.8 16.8 36.8C16.6 32.6 19.4 29.4 24 28.8C27 28.4 30 29.4 32 31.6Z" fill="#15121c"/><path d="M30.7 36.6C30.7 33.2 28 30.7 24.4 30.9C21 31.1 18.8 33.6 18.9 36.8C19.1 40.6 22 43 25.6 42.8C28.8 42.6 30.7 40 30.7 36.6ZM33.3 36.6C33.3 33.2 36 30.7 39.6 30.9C43 31.1 45.2 33.6 45.1 36.8C44.9 40.6 42 43 38.4 42.8C35.2 42.6 33.3 40 33.3 36.6Z" fill="#fff"/><ellipse cx="25.6" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><ellipse cx="38.4" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><circle cx="24.5" cy="34.9" r="1.3" fill="#fff"/><circle cx="37.3" cy="34.9" r="1.3" fill="#fff"/></g>';
// The outline is painted behind the ink so the narrow gaps between the legs stay open.
export const SQUID_PICTURE = `<path d="${SQUID_BODY}" fill="currentColor" stroke="${K}" stroke-width="5" paint-order="stroke" stroke-linejoin="round"/>${SQUID_DETAIL}`;

/** The other swim form: a tall egg of a head, a wide face under it and arms swept outwards. */
export const OCTOPUS_BODY = 'M32 2C43.4 2 51.6 10.4 51.6 21C51.6 25.4 50.4 29.2 48.4 32.4C50.8 34.4 51.8 37.4 51.2 40.6C50.9 42.4 50.2 43.8 49.2 45C50.4 49.4 53.4 52.8 58.2 53.4C60.8 53.8 61.2 57.2 58.6 58C52.6 59.6 46.8 57.2 43.4 52.4C43.8 55.4 44.6 57.6 45.8 59.4C47 61.6 44.6 63.4 42.4 62C39 59.8 37.2 56.4 36.7 52.6C36.4 55.2 35.8 57.8 34.7 59.8C33.2 61.6 32.2 57.6 32 54C31.8 57.6 30.8 61.6 29.3 59.8C28.2 57.8 27.6 55.2 27.3 52.6C26.8 56.4 25 59.8 21.6 62C19.4 63.4 17 61.6 18.2 59.4C19.4 57.6 20.2 55.4 20.6 52.4C17.2 57.2 11.4 59.6 5.4 58C2.8 57.2 3.2 53.8 5.8 53.4C10.6 52.8 13.6 49.4 14.8 45C13.8 43.8 13.1 42.4 12.8 40.6C12.2 37.4 13.2 34.4 15.6 32.4C13.6 29.2 12.4 25.4 12.4 21C12.4 10.4 20.6 2 32 2Z';
export const OCTOPUS_DETAIL = '<path d="M32 2C43.4 2 51.6 10.4 51.6 21C51.6 25.4 50.4 29.2 48.4 32.4C46.8 31 45.2 30 43.4 29.4C46.8 19.6 42.6 8.6 32 2Z" fill="#15121c" fill-opacity=".17"/><path d="M51.2 40.6C50.9 42.4 50.2 43.8 49.2 45C44.4 49 38.4 50.8 32 50.8C25.6 50.8 19.6 49 14.8 45C13.8 43.8 13.1 42.4 12.8 40.6C17.6 45.6 24.6 47.8 32 47.8C39.4 47.8 46.4 45.6 51.2 40.6Z" fill="#15121c" fill-opacity=".17"/><path d="M18.2 18.6C19 14 21.4 10.6 25 8.6" stroke="#fff" stroke-opacity=".85" stroke-width="2.6" fill="none" stroke-linecap="round"/><circle cx="18.4" cy="23.2" r="1.45" fill="#fff" fill-opacity=".85"/><g class="iw-squid-eyes"><path d="M32 31.6C34 29.4 37 28.4 40 28.8C44.6 29.4 47.4 32.6 47.2 36.8C47 41.8 43 45.2 38.4 45C35.8 44.9 33.6 44.2 32 43.4C30.4 44.2 28.2 44.9 25.6 45C21 45.2 17 41.8 16.8 36.8C16.6 32.6 19.4 29.4 24 28.8C27 28.4 30 29.4 32 31.6Z" fill="#15121c"/><path d="M30.7 36.6C30.7 33.2 28 30.7 24.4 30.9C21 31.1 18.8 33.6 18.9 36.8C19.1 40.6 22 43 25.6 42.8C28.8 42.6 30.7 40 30.7 36.6ZM33.3 36.6C33.3 33.2 36 30.7 39.6 30.9C43 31.1 45.2 33.6 45.1 36.8C44.9 40.6 42 43 38.4 42.8C35.2 42.6 33.3 40 33.3 36.6Z" fill="#fff"/><ellipse cx="25.6" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><ellipse cx="38.4" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><circle cx="24.5" cy="34.9" r="1.3" fill="#fff"/><circle cx="37.3" cy="34.9" r="1.3" fill="#fff"/></g>';
export const OCTOPUS_PICTURE = `<path d="${OCTOPUS_BODY}" fill="currentColor" stroke="${K}" stroke-width="5" paint-order="stroke" stroke-linejoin="round"/>${OCTOPUS_DETAIL}`;

/** Swaps the squid picture and the one-colour outline in ui-icons.js. */
export function adaptSquidArt(code) {
  const picture = /export const SQUID = svg\(`[\s\S]*?`, '0 0 64 64', 'iw-squid'\);/g;
  const outline = /export const SQUID_PATH = '[^']+';/g;
  if (code.match(picture)?.length !== 1 || code.match(outline)?.length !== 1) throw new Error('Squid art anchor changed');
  return code.replace(picture, () => `export const SQUID = svg(${JSON.stringify(SQUID_PICTURE)}, '0 0 64 64', 'iw-squid');\n`
    + `export const OCTOPUS = svg(${JSON.stringify(OCTOPUS_PICTURE)}, '0 0 64 64', 'iw-squid');\n/** The swim form that belongs to a look. */\n`
    + `export const swimmerArt = (style) => (style?.species === 'octoling' ? OCTOPUS : SQUID);`)
    .replace(outline, () => `export const SQUID_PATH = '${SQUID_BODY}';`);
}

/** Menus: an Octoling player is shown as an octopus, in the look chips, the pause card and the locker cards. */
export function adaptSwimmerMenus(code) {
  const once = (before, after) => {
    if (code.split(before).length !== 2) throw new Error('Swimmer menu anchor changed: ' + before);
    code = code.replace(before, () => after);
  };
  once('  WEAPON_ICONS, SUB_ICONS, SQUID, GLYPHS,', '  WEAPON_ICONS, SUB_ICONS, SQUID, swimmerArt, GLYPHS,');
  once('\n  _saveStyle(style) {', '\n  _swimmerArt(style = this._style()) { return swimmerArt(style); }\n  _saveStyle(style) {');
  const chips = /(class: 'iw-(?:lchip__squid|profile__squid|pyou__av)', html: )SQUID/g;
  if ((code.match(chips) || []).length < 3) throw new Error('Swimmer chip anchor changed');
  code = code.replace(chips, '$1(this._swimmerArt?.() || SQUID)');
  once('return `<span class="iw-ltile__squid">${SQUID}</span>`;',
    "return `<span class=\"iw-ltile__squid\">${this._swimmerArt(sec.key === 'species' ? { species: sec.values[i] } : style)}</span>`;");
  return code;
}
