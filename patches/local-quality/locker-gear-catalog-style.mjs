// Presentation for the equipment catalogue inside the weapon board. Base weapon selectors stay unchanged.
const MARK = '/* Loadout cosmetic catalogue */';
const STYLE = `
${MARK}
#ui-root .iw-loadout :is([data-cosmetic-only], [data-weapon-only])[hidden] { display: none !important; }
#ui-root .iw-loadout.is-gear-board .iw-loadout__hero { display: none !important; }
#ui-root .iw-loadout .iw-cosmetic-heading {
  position: absolute; display: flex; align-items: center; z-index: 3;
  left: calc(var(--x) + var(--u) * 6.4); top: calc(var(--u) * 2.75); height: calc(var(--u) * 2.5);
  padding-inline: .8em; border-radius: .35em; background: var(--a); color: var(--a-ink);
  font: 800 max(11px, calc(var(--u) * 1.25)) / 1 var(--z-body, sans-serif);
}
#ui-root .iw-loadout .iw-cosmetic-grid .iw-wcard__icon svg {
  width: 80%; height: 100%; color: #20212a;
}
#ui-root .iw-loadout .iw-cosmetic-label {
  position: absolute; left: 3%; right: 3%; bottom: calc(var(--u) * .28);
  color: var(--a-ink); font: 800 max(9px, calc(var(--u) * .82)) / 1.15 var(--z-body, sans-serif);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
#ui-root .iw-loadout .iw-cosmetic-preview {
  position: absolute; display: flex; flex-direction: column; align-items: center; justify-content: center; z-index: 1;
  box-sizing: border-box; left: calc(var(--x) + var(--u) * 57);
  top: calc(var(--u) * 10); width: calc(var(--u) * 33); height: calc(var(--u) * 29);
  gap: calc(var(--u) * .7); color: #252229; text-align: center; pointer-events: none;
}
#ui-root .iw-loadout .iw-cosmetic-preview-art { height: 74%; width: 82%; }
#ui-root .iw-loadout .iw-cosmetic-preview-art svg { width: 100%; height: 100%; filter: drop-shadow(0 4px 0 #0002); }
#ui-root .iw-loadout .iw-cosmetic-preview small { font: 800 max(11px, calc(var(--u) * 1.05)) / 1.2 var(--z-body, sans-serif); }
#ui-root .iw-loadout.is-gear-board [data-id="cosmetic-equip"]:disabled { opacity: .65; cursor: default; }
#ui-root .iw-loadout .iw-eqcard.is-cosmetic-active .iw-eqcard__name { background: var(--a); color: var(--a-ink); }
#ui-root .iw-loadout .iw-cosmetic-dock-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }

#ui-root .iw-loadout :is(.iw-cosmetic-grid .iw-wcard__icon,.iw-cosmetic-preview-art,.iw-eqrow .iw-eqcard__pic) .iw-gear-photo {
  display: block; width: 100%; height: 100%; min-width: 0; min-height: 0; object-fit: contain;
}
#ui-root .iw-loadout .iw-gear-photo[data-loading] { position: absolute; visibility: hidden; pointer-events: none; }
#ui-root .iw-loadout .iw-gear-photo-status {
  display: inline-block; max-width: 100%; font: 800 10px/1.15 var(--z-body,sans-serif);
  color: currentColor; text-align: center; overflow-wrap: anywhere;
}
@media (orientation: portrait) {
  :is(html.iw-touch #ui-root .iw-ui, #ui-root .iw-ui.is-touch) .iw-loadout.is-gear-board .iw-cosmetic-preview {
    /* Portrait uses the same top slot as the hidden live weapon preview, never above the gear grid. */
    top: 45px; bottom: auto; left: calc(50% - var(--hero-size) / 2);
    width: var(--hero-size); height: calc(var(--hero-block) - 9px);
  }
}
`;

export function adaptLockerGearCatalogStyle(rel, code) {
  if (rel !== 'styles/ui.css') return code;
  if (code.includes(MARK)) throw new Error('Loadout cosmetic stylesheet applied twice');
  return code + '\n' + STYLE;
}
