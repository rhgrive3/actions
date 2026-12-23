// Small inline SVG art for the account UI: icons, ink splats and player avatars.
import { AVATAR_COLORS as INKS } from '../../shared/rules.js';

export const svg = (body, vb = '0 0 24 24') => `<svg viewBox="${vb}" aria-hidden="true" focusable="false">${body}</svg>`;
export const stroke = (d) => svg(`<path d="${d}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`);

/** Icons the menu card needs; the dialog's full set is in icons.js. */
export const CORE_ICONS = {
  user: stroke('M12 12a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4ZM4 20.5c1.4-3.6 4.4-5.4 8-5.4s6.6 1.8 8 5.4'),
  chevron: stroke('M9.5 5.5 16 12l-6.5 6.5'),
  cloudOff: stroke('M3.5 3.5l17 17M9.3 6.5a6 6 0 0 1 8.8 4.05 4 4 0 0 1 2.4 6.6M16.5 18.5H7a4.75 4.75 0 0 1-.9-9.4'),
};

// Deterministic PRNG so the same player always gets the same splat.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** An ink splat path in a 100×100 box: a round body with `arms` rounded lobes (six spline points per lobe). */
export function splatPath(seed, { r = 34, arms = 8, reach = 12 } = {}) {
  const rand = rng(seed), pts = [], n = arms * 6;
  const phase = rand() * Math.PI * 2;
  const PROFILE = [1, .78, .3, -.12, .3, .78];   // lobe tip, shoulders, valley between lobes
  let lobe = 1;
  for (let i = 0; i < n; i++) {
    if (i % 6 === 0) lobe = 0.45 + rand() * 0.75;
    const a = phase + (i / n) * Math.PI * 2;
    const k = PROFILE[i % 6];
    const rad = r + (k > 0 ? reach * k * lobe : reach * k) + (rand() - 0.5) * 1.6;
    pts.push([50 + Math.cos(a) * rad, 50 + Math.sin(a) * rad]);
  }
  // closed Catmull-Rom spline through the points
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d + 'Z';
}


export const inkFor = (key) => INKS[hashString(String(key || '').toLowerCase()) % INKS.length];

// Player icons in a 64 box: outlined ink-coloured body + the game's mascot eyes. The squid is the game's own
// mascot (patches/local-quality/squid-art.mjs); the others are drawn to match it.
const K = '#15121c';
const eyes = (y, gap = 6, r = 1) => `<ellipse cx="${32 - gap}" cy="${y}" rx="${4.6 * r}" ry="${5.6 * r}" fill="#fff" stroke="${K}" stroke-width="2.4"/>`
  + `<ellipse cx="${32 + gap}" cy="${y}" rx="${4.6 * r}" ry="${5.6 * r}" fill="#fff" stroke="${K}" stroke-width="2.4"/>`
  + `<ellipse cx="${33 - gap}" cy="${y + 1}" rx="${2.2 * r}" ry="${3 * r}" fill="${K}"/><ellipse cx="${31 + gap}" cy="${y + 1}" rx="${2.2 * r}" ry="${3 * r}" fill="${K}"/>`;
const shine = (d) => `<path d="${d}" stroke="#fff" stroke-opacity=".55" stroke-width="3" fill="none" stroke-linecap="round"/>`;
const starPath = (() => {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 13 : 28;
    d += `${i ? 'L' : 'M'}${(32 + Math.cos(a) * r).toFixed(1)} ${(34 + Math.sin(a) * r).toFixed(1)}`;
  }
  return d + 'Z';
})();

const ICON_ART = {
  squid: {   // same drawing as patches/local-quality/squid-art.mjs
    body: '<path d="M32 2C33.9 2 35.2 3.2 36.6 4.9C43.4 13 52 20.6 58.4 29.6C60.6 32.9 58.9 36.4 55.2 36.3C52.4 36.2 49.8 35.6 47.2 35.4C47.6 38 47.4 40.8 46.8 43.2C47.4 45.4 48.8 47 50.4 48.6C54.6 52 55.8 56.6 53.3 61.2C52.7 62.3 51.5 62.4 50.6 61.6C46.6 58.2 44.4 54.4 44.6 50.2C43.9 49.2 43.4 48.4 42.8 47.8C43.6 51.4 43.2 54.2 41.4 56.2C39.6 57.6 37.6 55.4 37.3 51.2C37.3 55 36.6 57.6 34.9 58.6C33.2 59.2 32.2 56.2 32 52.4C31.8 56.2 30.8 59.2 29.1 58.6C27.4 57.6 26.7 55 26.7 51.2C26.4 55.4 24.4 57.6 22.6 56.2C20.8 54.2 20.4 51.4 21.2 47.8C20.6 48.4 20.1 49.2 19.4 50.2C19.6 54.4 17.4 58.2 13.4 61.6C12.5 62.4 11.3 62.3 10.7 61.2C8.2 56.6 9.4 52 13.6 48.6C15.2 47 16.6 45.4 17.2 43.2C16.6 40.8 16.4 38 16.8 35.4C14.2 35.6 11.6 36.2 8.8 36.3C5.1 36.4 3.4 32.9 5.6 29.6C12 20.6 20.6 13 27.4 4.9C28.8 3.2 30.1 2 32 2Z" stroke-width="5" paint-order="stroke"/>',
    extra: '<path d="M32 2C33.9 2 35.2 3.2 36.6 4.9C43.4 13 52 20.6 58.4 29.6C60.6 32.9 58.9 36.4 55.2 36.3C52.4 36.2 49.8 35.6 47.2 35.4C47.4 27 42.6 21.6 38.8 15.8C36 11.4 33.6 6.8 32 2Z" fill="#15121c" fill-opacity=".17"/><path d="M16.8 35.4C14.2 35.6 11.6 36.2 8.8 36.3C6.4 36.4 4.8 34.9 4.7 32.9C9.2 33.4 14 31.6 18.6 28.6C17.4 30.8 16.8 33 16.8 35.4Z" fill="#15121c" fill-opacity=".17"/><path d="M50.4 48.6C54.6 52 55.8 56.6 53.3 61.2C52.7 62.3 51.5 62.4 50.6 61.6C46.6 58.2 44.4 54.4 44.6 50.2C46.6 51.6 49 51 50.4 48.6ZM13.6 48.6C9.4 52 8.2 56.6 10.7 61.2C11.3 62.3 12.5 62.4 13.4 61.6C17.4 58.2 19.6 54.4 19.4 50.2C17.4 51.6 15 51 13.6 48.6Z" fill="#15121c" fill-opacity=".4"/><path d="M46.8 43.2C46.2 45.6 44.8 47 42.8 47.8C36 50.4 28 50.4 21.2 47.8C19.2 47 17.8 45.6 17.2 43.2C21.4 46.6 26.6 48 32 48C37.4 48 42.6 46.6 46.8 43.2Z" fill="#15121c" fill-opacity=".17"/><path d="M22.6 18.6C25.8 15 28 12 30 8.4" stroke="#fff" stroke-opacity=".85" stroke-width="2.6" fill="none" stroke-linecap="round"/><circle cx="19" cy="22.4" r="1.45" fill="#fff" fill-opacity=".85"/><g class="iw-squid-eyes"><path d="M32 31.6C34 29.4 37 28.4 40 28.8C44.6 29.4 47.4 32.6 47.2 36.8C47 41.8 43 45.2 38.4 45C35.8 44.9 33.6 44.2 32 43.4C30.4 44.2 28.2 44.9 25.6 45C21 45.2 17 41.8 16.8 36.8C16.6 32.6 19.4 29.4 24 28.8C27 28.4 30 29.4 32 31.6Z" fill="#15121c"/><path d="M30.7 36.6C30.7 33.2 28 30.7 24.4 30.9C21 31.1 18.8 33.6 18.9 36.8C19.1 40.6 22 43 25.6 42.8C28.8 42.6 30.7 40 30.7 36.6ZM33.3 36.6C33.3 33.2 36 30.7 39.6 30.9C43 31.1 45.2 33.6 45.1 36.8C44.9 40.6 42 43 38.4 42.8C35.2 42.6 33.3 40 33.3 36.6Z" fill="#fff"/><ellipse cx="25.6" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><ellipse cx="38.4" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><circle cx="24.5" cy="34.9" r="1.3" fill="#fff"/><circle cx="37.3" cy="34.9" r="1.3" fill="#fff"/></g>',
  },
  octo: {
    body: '<path d="M32 2C43.4 2 51.6 10.4 51.6 21C51.6 25.4 50.4 29.2 48.4 32.4C50.8 34.4 51.8 37.4 51.2 40.6C50.9 42.4 50.2 43.8 49.2 45C50.4 49.4 53.4 52.8 58.2 53.4C60.8 53.8 61.2 57.2 58.6 58C52.6 59.6 46.8 57.2 43.4 52.4C43.8 55.4 44.6 57.6 45.8 59.4C47 61.6 44.6 63.4 42.4 62C39 59.8 37.2 56.4 36.7 52.6C36.4 55.2 35.8 57.8 34.7 59.8C33.2 61.6 32.2 57.6 32 54C31.8 57.6 30.8 61.6 29.3 59.8C28.2 57.8 27.6 55.2 27.3 52.6C26.8 56.4 25 59.8 21.6 62C19.4 63.4 17 61.6 18.2 59.4C19.4 57.6 20.2 55.4 20.6 52.4C17.2 57.2 11.4 59.6 5.4 58C2.8 57.2 3.2 53.8 5.8 53.4C10.6 52.8 13.6 49.4 14.8 45C13.8 43.8 13.1 42.4 12.8 40.6C12.2 37.4 13.2 34.4 15.6 32.4C13.6 29.2 12.4 25.4 12.4 21C12.4 10.4 20.6 2 32 2Z" stroke-width="5" paint-order="stroke"/>',
    extra: '<path d="M32 2C43.4 2 51.6 10.4 51.6 21C51.6 25.4 50.4 29.2 48.4 32.4C46.8 31 45.2 30 43.4 29.4C46.8 19.6 42.6 8.6 32 2Z" fill="#15121c" fill-opacity=".17"/><path d="M51.2 40.6C50.9 42.4 50.2 43.8 49.2 45C44.4 49 38.4 50.8 32 50.8C25.6 50.8 19.6 49 14.8 45C13.8 43.8 13.1 42.4 12.8 40.6C17.6 45.6 24.6 47.8 32 47.8C39.4 47.8 46.4 45.6 51.2 40.6Z" fill="#15121c" fill-opacity=".17"/><path d="M18.2 18.6C19 14 21.4 10.6 25 8.6" stroke="#fff" stroke-opacity=".85" stroke-width="2.6" fill="none" stroke-linecap="round"/><circle cx="18.4" cy="23.2" r="1.45" fill="#fff" fill-opacity=".85"/><g class="iw-squid-eyes"><path d="M32 31.6C34 29.4 37 28.4 40 28.8C44.6 29.4 47.4 32.6 47.2 36.8C47 41.8 43 45.2 38.4 45C35.8 44.9 33.6 44.2 32 43.4C30.4 44.2 28.2 44.9 25.6 45C21 45.2 17 41.8 16.8 36.8C16.6 32.6 19.4 29.4 24 28.8C27 28.4 30 29.4 32 31.6Z" fill="#15121c"/><path d="M30.7 36.6C30.7 33.2 28 30.7 24.4 30.9C21 31.1 18.8 33.6 18.9 36.8C19.1 40.6 22 43 25.6 42.8C28.8 42.6 30.7 40 30.7 36.6ZM33.3 36.6C33.3 33.2 36 30.7 39.6 30.9C43 31.1 45.2 33.6 45.1 36.8C44.9 40.6 42 43 38.4 42.8C35.2 42.6 33.3 40 33.3 36.6Z" fill="#fff"/><ellipse cx="25.6" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><ellipse cx="38.4" cy="36.6" rx="3.5" ry="4.1" fill="#15121c"/><circle cx="24.5" cy="34.9" r="1.3" fill="#fff"/><circle cx="37.3" cy="34.9" r="1.3" fill="#fff"/></g>',
  },
  jelly: {
    body: '<path d="M21 40 Q16 48 21 53 Q25 58 20 62 M32 41 Q28 49 33 54 Q37 58 32 62 M43 40 Q39 48 44 53 Q48 58 43 62" fill="none" stroke-width="3.4" stroke-linecap="round"/>'
      + '<path d="M8 38 C8 19 19 8 32 8 C45 8 56 19 56 38 Q52 43 47 38 Q43 43 39.5 38 Q36 43 32 38 Q28 43 24.5 38 Q21 43 17 38 Q12 43 8 38 Z"/>',
    extra: shine('M17 21 Q22 14 29 12.5') + eyes(27, 7),
  },
  fish: {
    body: '<path d="M6 33 C13 18 33 15 44 26 L57 15 C59 21 57 28 54 33 C57 38 59 45 57 51 L44 40 C33 51 13 48 6 33 Z"/>'
      + '<path d="M26 17 Q31 9 39 11 L37 21 Z"/>',
    extra: '<ellipse cx="20" cy="30" rx="4.6" ry="5.6" fill="#fff" stroke="#15121c" stroke-width="2.4"/><ellipse cx="21" cy="31" rx="2.2" ry="3" fill="#15121c"/>'
      + '<path d="M11 37 Q15 39 19 37.5" stroke="#15121c" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
  },
  crab: {
    body: '<path d="M14 40 L5 46 M15 45 L8 53 M50 40 L59 46 M49 45 L56 53" fill="none" stroke-width="3.4" stroke-linecap="round"/>'
      + '<path d="M17 30 L12 19 M47 30 L52 19" fill="none" stroke-width="3.4"/>'
      + '<path d="M12 4 C4 6 3 17 10 21 C15 23 19 19 18 14 L13 15 L16 9 Z"/><path d="M52 4 C60 6 61 17 54 21 C49 23 45 19 46 14 L51 15 L48 9 Z"/>'
      + '<path d="M10 40 C10 29 20 24 32 24 C44 24 54 29 54 40 C54 50 44 55 32 55 C20 55 10 50 10 40 Z"/>',
    extra: shine('M17 33 Q21 28 27 27') + '<path d="M27 25 L26 17 M37 25 L38 17" stroke="#15121c" stroke-width="3"/>'
      + eyes(15, 6, .8) + '<path d="M27 45 Q32 49 37 45" stroke="#15121c" stroke-width="2.4" fill="none" stroke-linecap="round"/>',
  },
  star: {
    body: `<path d="${starPath}"/>`,
    extra: shine('M27 15 L30 9') + eyes(34, 5, .85),
  },
};

function iconMarkup(name, fill) {
  const art = ICON_ART[name] || ICON_ART.squid;
  return `<g transform="translate(23 21) scale(.84)"><g fill="${fill}" stroke="${K}" stroke-width="3.4" stroke-linejoin="round">${art.body}</g>${art.extra}</g>`;
}

/** Player avatar: the chosen icon in white on a splat of the chosen ink (defaults: squid, ink from the login id).
 *  `user` may be a preview { loginId, avatarIcon, avatarColor }. Guests get a grey squid. */
export function avatarSVG(user) {
  if (!user) return `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="${splatPath(7)}" style="fill:var(--a, #6b6482)"/>${iconMarkup('squid', '#fff')}</svg>`;
  const ink = INKS.includes(user.avatarColor) ? user.avatarColor : inkFor(user.loginId);
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="${splatPath(hashString(user.loginId))}" fill="${ink}"/>${iconMarkup(user.avatarIcon, '#fff')}</svg>`;
}
