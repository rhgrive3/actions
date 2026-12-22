// The ZEVANT logo: one drawn mark for the title, the loading screen, home and credits. Build-time only.
// Heavy cut capitals on a shared slant. The Z stands taller and its foot runs under the whole word,
// then breaks into drips; the A's crossbar is a drop of ink. Own outlines, no font involved.
// Upright coordinates, cap height 0..100; the outer group slants the lot.
const LETTERS = 'M106 0H168V25H136V38H162V61H136V75H168V100H106ZM172 0H205L216 60L227 0H260L235 100H197ZM264 0H302L327 100H294L283 42L272 100H239ZM331 0H361L379 47V0H409V100H379L361 53V100H331ZM413 0H489V27H466V100H436V27H413Z';
const Z = 'M-4 -24H100V10L46 84H98V110H300C330 110 352 109 380 111C410 113 440 108 474 110C462 116 440 117 420 118C400 119 398 128 390 128C382 128 384 120 366 120C350 120 352 140 343 140C334 140 336 121 318 122H-10V92L48 8H-4Z';
const DROP = 'M283 62C291 76 296 82 296 89A13 13 0 0 1 270 89C270 82 275 76 283 62Z';
const SPECKS = 'M-15 -30A7 7 0 1 1 -29 -30A7 7 0 1 1 -15 -30ZM-34 -12A4 4 0 1 1 -42 -12A4 4 0 1 1 -34 -12ZM497 116A5 5 0 1 1 487 116A5 5 0 1 1 497 116Z';
const LINE = '#17121f';
export const LOGO_VIEWBOX = '-54 -48 562 200';
const SLANT = 'skewX(-12)';

/** `ink` paints the Z, the drips and the drop; `face` paints the other letters. */
export function zevantLogoArt({ ink = 'var(--a)', face = '#fff' } = {}) {
  const all = Z + LETTERS + SPECKS;
  return `<g transform="${SLANT}"><g fill="${LINE}" stroke="${LINE}" stroke-width="18" stroke-linejoin="round"><path d="${all}"/><path transform="translate(0 7)" d="${all}"/></g>` +
    `<path fill="${face}" d="${LETTERS}"/><path style="fill:${ink}" d="${Z}${SPECKS}"/><path style="fill:${ink}" d="${DROP}"/></g>`;
}
/** The silhouette without its outline, as a CSS mask. */
export const LOGO_MASK = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO_VIEWBOX}" preserveAspectRatio="none"><path transform="${SLANT}" d="${Z}${LETTERS}"/></svg>`)}")`;
export const zevantLogoSVG = `<svg viewBox="${LOGO_VIEWBOX}" aria-hidden="true">${zevantLogoArt()}</svg>`;

/** Menu logo sizes, and the title: its heading keeps its text and box, the mark is drawn over them. */
export const LOGO_CSS = `
#ui-root .iw-logo--mark { display: block; }
#ui-root .iw-logo--mark svg { display: block; width: 5.2em; height: auto; overflow: visible; }
#ui-root .iw-launch__wordmark { box-sizing: border-box; width: 4.2em; height: 1.495em; line-height: 1.495em; margin: -.07em 0 -.07em -.17em; padding: 0; letter-spacing: -.12em; color: transparent; text-shadow: none; }
@media (max-height: 500px) { #ui-root .iw-launch__wordmark { margin-block: -.17em -.15em; } #ui-root .iw-launch__eyebrow { margin-bottom: 8px; } #ui-root .iw-launch__action { margin-top: 18px; } }
#ui-root .iw-launch__wordmark::after { content: none; }
#ui-root .iw-launch__wordmark::before {
  content: ''; position: absolute; inset: 0;
  background: url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO_VIEWBOX}">${zevantLogoArt({ ink: '#d4fb50' })}</svg>`)}") 0 50% / contain no-repeat;
}
`;
