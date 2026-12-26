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

const ON = 'html:not(.iw-hud-live-layers-off)';

const HUD_CSS = `
/* kid form: the worn tank shows the ink (hud-live-cost-adapter.mjs) */
.iw-tank:not(.is-swim) .iw-tank__cv { visibility: hidden; }
/* moving parts are painted once and then only moved */
${ON} .iw-ret, ${ON} .iw-mk.is-off .iw-mk__arrow { will-change: transform; }
${ON} .iw-mk.is-ready .iw-mk__tag { animation: none; }
${ON} .iw-mk.is-ready .iw-mk__tag::before { content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; opacity: 0;
  box-shadow: 0 0 0 2px var(--k), 0 0 0 5px rgba(255, 255, 255, .7), 0 0 14px 4px var(--c); animation: iw-mk-glow 1s ease-in-out infinite; }
@keyframes iw-mk-glow { 50% { opacity: 1; } }
`;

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
  return replaceOnce(code,
    "    this.markers = Array.from({ length: 8 }, ",
    "    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('iwHudLiveLayers') === '0') document.documentElement.classList.add('iw-hud-live-layers-off');\n" +
    "    this.markers = Array.from({ length: 8 }, ",
    'hud-live-cost: comparison switch');
}
