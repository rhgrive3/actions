// In-match HUD: no draining ink gauges in kid form, and no per-frame repaints that change nothing.
//
// 1. Ink gauges (owner request, 2026-12-26). Splatoon 3 shows the remaining ink on the tank the
//    player wears; the on-screen tank belongs to squid form. The canister beside the reticle and
//    the ring around the fire button drained on every shot in kid form. Both are gone; the worn
//    tank, the squid-form tank, the dimmed sub button and the low-ink call are unchanged.
//
// 2. Repaints. With the HUD hidden, a live match on iPad ran about 7 ms per frame shorter in three
//    of four blocks (2026-12-26). These parts were painted again every frame although only their
//    position, angle or opacity changed:
//      - the arrow of an off-screen teammate turns inside its marker,
//      - a ready teammate's glow animated box-shadow,
//      - the reticle (two drop-shadows) follows the camera,
//      - the teammate tag was rescaled in steps of 0.2 % of its size.
//    The first three now move as ready-made layers; the tag is rescaled in steps of 0.9 %.
//
// ?iwHudLiveLayers=0 restores the previous layers of item 2.
//
// 3. Screen-sized layers. The teammate markers and the reticle move as layers of their own, so
//    the browser puts everything drawn after them into layers too. Parts without one of their own
//    were merged there: the turf share, the prompt and an empty boss container each sat in a
//    layer as large as the screen (12.5 MB at 1133x691, 2x), and every change of the turf share
//    repainted or rebuilt one. Each part now has a small layer, and the two transparent
//    full-screen veils (scope, open map) are not drawn until they are used.
//
// ?iwHudSmallLayers=0 restores the previous layers of item 3.
//
// 4. Roster icons. An icon gets is-readyflash when its player's special fills and nothing ever took it
//    away: it kept glowing and bobbing after the special was used and after a splat, one more icon each
//    time, until all eight moved for the rest of the match. It now ends with the special. While a
//    special is ready the icon keeps its glow and turning ring but no longer bobs by about one pixel:
//    that made a filtered layer of its own, composited again every frame. The turning ring (cut out by a
//    mask) and the arrow under the player's own icon (two drop-shadows) still move, but the mask and the
//    shadows are now drawn once inside the moving box instead of being applied to it on every frame.
//
// 5. Teammate markers. On touch screens a ready teammate's tag already has a steady glow
//    (styles/mobile.css), so the pulsing one of item 2 is not laid over it. An off-screen marker holds
//    a moving arrow, so its distance fade blended the whole marker as a group on every frame; the tag
//    and the arrow, which do not overlap, now fade on their own.

const ON = 'html:not(.iw-hud-live-layers-off)';
export const SMALL_LAYERS_OFF = 'iw-hud-small-layers-off';
const SMALL = `html:not(.${SMALL_LAYERS_OFF})`;
const SMALL_PARTS = ['.iw-mk', '.iw-hud__top', '.iw-sp', '.iw-turf', '.iw-feed', '.iw-shield', '.iw-hit', '.iw-kill', '.iw-tank', '.iw-subaim', '.iw-tpops',
  '.iw-kcards', '.iw-callouts', '.iw-prompt', '.iw-counts'];

const HUD_CSS = `
/* kid form: the worn tank shows the ink (hud-live-cost-adapter.mjs) */
.iw-tank:not(.is-swim) .iw-tank__cv { visibility: hidden; }
/* moving parts are painted once and then only moved */
${ON} .iw-ret, ${ON} .iw-mk.is-off .iw-mk__arrow { will-change: transform; }
${ON} .iw-mk.is-ready .iw-mk__tag { animation: none; }
${ON} .iw-mk.is-ready .iw-mk__tag::before { content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; opacity: 0;
  box-shadow: 0 0 0 2px var(--k), 0 0 0 5px rgba(255, 255, 255, .7), 0 0 14px 4px var(--c); animation: iw-mk-glow 1s ease-in-out infinite; }
@keyframes iw-mk-glow { 50% { opacity: 1; } }
html.iw-touch-ui${ON.slice(4)} .iw-hud .iw-sq:is(.is-ready, .is-readyflash) .iw-sq__badge { animation: none; will-change: auto; }
${ON} .iw-sq__spark { background: none; -webkit-mask: none; mask: none; }
${ON} .iw-sq__spark::before { content: ''; position: absolute; inset: 0; border-radius: 50%;
  background: conic-gradient(from 0deg, transparent 0 20%, var(--tc-l) 25%, transparent 32% 70%, #fff 75%, transparent 80%);
  -webkit-mask: radial-gradient(circle, transparent 48%, #000 52%, #000 64%, transparent 68%); mask: radial-gradient(circle, transparent 48%, #000 52%, #000 64%, transparent 68%); }
${ON} .iw-sq__you { border-color: transparent; filter: none; }
${ON} .iw-sq__you::before { content: ''; position: absolute; left: -6px; top: -6px; border: 6px solid transparent; border-bottom: 7px solid #fff;
  filter: drop-shadow(0 0 1px var(--k)) drop-shadow(0 0 1px var(--k)); }
html.iw-touch-ui .iw-hud .iw-mk.is-ready .iw-mk__tag::before { content: none; }
${ON} .iw-mk.is-off { opacity: 1; }
${ON} .iw-mk.is-off .iw-mk__tag { opacity: calc(.9 * (1 - var(--far, 0) * .45)); }
${ON} .iw-mk.is-off .iw-mk__arrow { opacity: calc(1 - var(--far, 0) * .45); }
/* one small layer per part instead of merged screen-sized ones */
${SMALL} .iw-hud :is(${SMALL_PARTS.join(', ')}) { will-change: transform; }
${SMALL} .iw-scope:not(.is-used) { visibility: hidden; transition: opacity 85ms ease-out, visibility 0s 85ms; }
${SMALL} .iw-map-dim:not(.is-on) { visibility: hidden; transition: opacity .25s, visibility 0s .25s; }
`;

// Whole device pixels: a fraction is drawn into the marker again instead of moving it.
export const MARKER_POSITION = [
  "      el.style.transform = `translate3d(${(+m.x).toFixed(1)}px,${(+m.y).toFixed(1)}px,0)`;\n",
  "      const dp = globalThis.devicePixelRatio || 1;\n" +
  "      el.style.transform = `translate3d(${+(Math.round(m.x * dp) / dp).toFixed(3)}px,${+(Math.round(m.y * dp) / dp).toFixed(3)}px,0)`;\n",
];
export function adaptHudLiveCost(rel, code, replaceOnce) {
  if (rel === 'styles/hud.css') return code + HUD_CSS;
  if (rel === 'styles/mobile.css') {
    // The ring's own rules have nothing left to style.
    const rules = /^\.iwm-b__ink \{[^}]*\}\n|^\.iwm-b--fire\.is-low \.iwm-b__ink \{[^}]*\}\n/gm;
    if ((code.match(rules) || []).length !== 2) throw new Error('INKWAVE hud-live-cost conflict: fire ring styles');
    return code.replace(rules, '');
  }
  if (rel === 'src/core/mobile.js') {
    code = replaceOnce(code,
      "        ${id === 'fire' || id === 'brushFire' ? '<i class=\"iwm-b__ink\"></i>' : ''}\n", '',
      'hud-live-cost: fire ring markup');
    return replaceOnce(code,
      "    const ik = Math.round(clamp(ink, 0, 1) * 50) / 50;\n" +
      "    if (ik !== L.ink) { L.ink = ik; E.fire.style.setProperty('--ink', ik.toFixed(2)); E.brushFire?.style.setProperty('--ink', ik.toFixed(2)); }\n", '',
      'hud-live-cost: fire ring level');
  }
  if (rel !== 'src/ui/hud.js') return code;
  code = replaceOnce(code, '    this._drawTank(dt, sub, low, nosub);\n', '    if (swimTank) this._drawTank(dt, sub, low, nosub);\n', 'hud-live-cost: tank is drawn in squid form');
  code = replaceOnce(code, '      const farCSS = far.toFixed(2);\n', '      const farCSS = (Math.round(far * 20) / 20).toFixed(2);\n', 'hud-live-cost: tag scale steps');
  code = replaceOnce(code, ...MARKER_POSITION, 'hud-live-cost: marker position');
  code = replaceOnce(code, "        el.classList.toggle('is-ready', !!p.specialReady && !!p.alive);\n",
    "        el.classList.toggle('is-ready', !!p.specialReady && !!p.alive);\n" +
    "        if (!p.specialReady || !p.alive) el.classList.remove('is-readyflash');\n", 'hud-live-cost: ready flash ends');
  code = replaceOnce(code,
    "      this.scopeMask.style.opacity = scope.toFixed(3);\n",
    "      this.scopeMask.style.opacity = scope.toFixed(3);\n      this.scopeMask.classList.toggle('is-used', scope > 0);\n", 'hud-live-cost: scope veil');
  return replaceOnce(code,
    "    this.markers = Array.from({ length: 8 }, ",
    `    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('iwHudSmallLayers') === '0') document.documentElement.classList.add('${SMALL_LAYERS_OFF}');\n` +
    "    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('iwHudLiveLayers') === '0') document.documentElement.classList.add('iw-hud-live-layers-off');\n" +
    "    this.markers = Array.from({ length: 8 }, ",
    'hud-live-cost: comparison switch');
}
