// In-match HUD: stop invisible looping animations from owning compositor layers.
//
// A looping translate/rotate animation makes a compositor layer even at opacity 0:
// WebKit's RenderLayerCompositor::requiresCompositingForAnimation looks at the animated
// property, not at the opacity. Elements painted later that overlap it then need further
// layers, and the browser blends them all over the game canvas every frame.
// Two animations did this for the whole match while showing nothing:
//   - the bobbing "you" arrow under the seven roster icons that are not the player,
//   - the spinning spawn-shield ring while the shield is down.
// Both are drawn at opacity 0 in those states, so removing their boxes leaves the picture
// unchanged. The ring keeps turning until the shield's fade-out has finished.
//
// The special button's glow (will-change: opacity at opacity 0) is left alone on purpose:
// without its layer, WebKit paints the last touch controls into the parent, which gives that
// parent another screen-sized layer (measured in WebKit 26.5, 2026-12-25).
//
// ?iwHudIdleLayers=0 restores the previous behaviour.

const ON = 'html:not(.iw-hud-idle-layers-off)';
// The ring fades for .3s and rescales for .4s after the shield drops (styles/hud.css).
export const SHIELD_REST_MS = 450;

const HUD_CSS = `
/* invisible looping animations must not own compositor layers (hud-idle-layers-adapter.mjs) */
${ON} .iw-sq:not(.is-self) .iw-sq__you, ${ON} .iw-shield.is-rest:not(.is-up) svg { display: none; }
`;
export function adaptHudIdleLayers(rel, code, replaceOnce) {
  if (rel === 'styles/hud.css') return code + HUD_CSS;
  if (rel !== 'src/ui/hud.js') return code;
  code = replaceOnce(code,
    "    this.shield = h('div', { class: 'iw-shield', ",
    "    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('iwHudIdleLayers') === '0') document.documentElement.classList.add('iw-hud-idle-layers-off');\n" +
    "    this.shield = h('div', { class: 'iw-shield is-rest', ",
    'hud-idle-layers: resting shield');
  return replaceOnce(code,
    "    if (inv !== L.inv) { L.inv = inv; this.shield.classList.toggle('is-up', inv); }",
    "    if (inv !== L.inv) {\n" +
    "      L.inv = inv; this.shield.classList.toggle('is-up', inv);\n" +
    "      if (inv) { this._iwShieldUps = (this._iwShieldUps || 0) + 1; this._iwShieldTurning = true; this.shield.classList.remove('is-rest'); }\n" +
    "      else if (this._iwShieldTurning) {\n" +
    "        const ups = this._iwShieldUps; this._iwShieldTurning = false;\n" +
    `        setTimeout(() => { if (ups === this._iwShieldUps) this.shield.classList.add('is-rest'); }, ${SHIELD_REST_MS});\n` +
    "      }\n" +
    "    }",
    'hud-idle-layers: shield fade');
}
