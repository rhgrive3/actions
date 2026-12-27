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
  // Position and arrow angle change independently. Preserve the existing
  // marker invalidation key and the exact CSS rounding for each component.
  code = replaceOnce(code, MARKER_POSITION[0] +
    "      if (!on) el.lastChild.style.transform = `rotate(${(+m.angle || 0).toFixed(3)}rad)`;\n",
    `      const dp = globalThis.devicePixelRatio || 1;
      const left = Math.round(m.x * dp) / dp, top = Math.round(m.y * dp) / dp;
      if (el._markerLeft !== left || el._markerTop !== top) {
        el.style.transform = \`translate3d(\${+left.toFixed(3)}px,\${+top.toFixed(3)}px,0)\`;
        el._markerLeft = left; el._markerTop = top;
      }
      if (!on) {
        const arrow = el.lastChild, angle = (+m.angle || 0).toFixed(3);
        if (arrow._markerAngle !== angle) {
          arrow.style.transform = \`rotate(\${angle}rad)\`;
          arrow._markerAngle = angle;
        }
      }
`, 'hud-live-cost: independent marker position and arrow');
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
