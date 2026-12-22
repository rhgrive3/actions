// Build-time only: cosmetic equipment is the real locker model catalogue.
// The separate loadout ability editor is deliberately not touched.
import { adaptLockerGearCatalogStyle } from './locker-gear-catalog-style.mjs';

function once(source, before, after, label) {
  const i = source.indexOf(before);
  if (i < 0 || source.indexOf(before, i + before.length) !== -1)
    throw new Error('Locker gear catalogue conflict: ' + label);
  return source.slice(0, i) + after + source.slice(i + before.length);
}

function adaptLockerMenu(code) {
  // Work within the locker function only, without changing other screen actions.
  const start = code.indexOf('  _scr_locker() {');
  const end = code.indexOf('  // ================================================================ SCREEN: loadout', start);
  if (start < 0 || end < 0) throw new Error('Locker gear catalogue: locker screen boundary missing');
  let locker = code.slice(start, end);
  const change = (before, after, label) => { locker = once(locker, before, after, label); };

  change("    const reduced = prefersReducedMotion();",
    `    const reduced = prefersReducedMotion();
    const gearSlot = key => key === 'hat' || key === 'outfit';
    const gearLabel = key => key === 'hat' ? (LANG === 'ja' ? 'アタマ' : 'HEADGEAR')
      : (LANG === 'ja' ? 'フク・クツ（セット）' : 'CLOTHES & SHOES (SET)');
    const gearPageSize = 12;
    let gearPage = 0, gearCandidate = null, gearTouchArmed = null;
    const initialSlot = tabs[tabIdx].id;
    if (gearSlot(initialSlot)) gearPage = Math.floor((style[initialSlot] | 0) / gearPageSize);`, 'local state');
  change("h('span', null, t.label));",
    "h('span', null, gearSlot(t.id) ? gearLabel(t.id) : t.label));", 'truthful category labels');

  // A deterministic 2D equipment card: no portrait canvas or live Character required.
  change("    const panel = this._panel('iw-lpanel iw-in', gridWrap, info);",
    `    const gearPreviewArt = h('span', { class: 'iw-lgear-preview-art', 'aria-hidden': 'true' });
    const gearPreviewName = h('strong'), gearPreviewState = h('small');
    const gearPreview = h('div', { class: 'iw-lgear-preview', role: 'status', 'aria-live': 'polite' },
      gearPreviewArt, h('div', { class: 'iw-lgear-preview-text' }, gearPreviewState, gearPreviewName));
    const gearEquip = this._btn({ id: 'locker-gear-equip', label: LANG === 'ja' ? '装備する' : 'EQUIP', icon: GLYPHS.check, sound: null,
      cls: 'iw-btn--primary iw-lgear-equip', accept: () => { if (gearCandidate && !isOn(gearCandidate)) wear(gearCandidate, 'key'); } });
    const gearPrev = h('button', { class: 'iw-lgear-page-btn', 'aria-label': LANG === 'ja' ? '前のページ' : 'Previous page' }, '‹');
    const gearNext = h('button', { class: 'iw-lgear-page-btn', 'aria-label': LANG === 'ja' ? '次のページ' : 'Next page' }, '›');
    const gearPageText = h('span', { class: 'iw-lgear-page-text', 'aria-live': 'polite' });
    this._bind(gearPrev, { id: 'locker-gear-prev', accept: () => changeGearPage(-1) });
    this._bind(gearNext, { id: 'locker-gear-next', accept: () => changeGearPage(1) });
    const gearPages = h('div', { class: 'iw-lgear-pages' }, gearPrev, gearPageText, gearNext);
    const gearActions = h('div', { class: 'iw-lgear-actions' }, gearPages, gearEquip);
    const panel = this._panel('iw-lpanel iw-in', gridWrap, info, gearActions);`, 'preview and actions');

  change("    const sheet = h('div', { class: 'iw-lsheet' });",
    `    const sheet = h('div', { class: 'iw-lsheet' });
    const gearDockCards = new Map();
    for (const key of ['hat', 'outfit']) {
      const name = h('strong'), icon = h('span', { class: 'iw-lgear-dock-icon', 'aria-hidden': 'true' });
      const card = h('button', { class: 'iw-lgear-dock-card' },
        icon,
        h('span', { class: 'iw-lgear-dock-copy' }, h('small', null, gearLabel(key)), name));
      this._bind(card, { id: 'locker-gear-dock-' + key, accept: () => {
        const i = tabs.findIndex(tab => tab.id === key);
        if (i >= 0 && selectTab(i, true)) this._setFocus(equippedTile(), { snap: false });
      } });
      gearDockCards.set(key, { card, name, icon });
    }
    const gearDock = h('div', { class: 'iw-lgear-dock', 'aria-label': LANG === 'ja' ? '装備中' : 'Current equipment' },
      h('span', { class: 'iw-lgear-dock-title' }, LANG === 'ja' ? '装備中' : 'EQUIPPED'), ...Array.from(gearDockCards.values(), v => v.card));`, 'equipped dock');
  change("      body, tag, spinHint,",
    "      gearPreview, body, tag, spinHint, gearDock,", 'screen regions');

  change("      if (sec.key === 'outfit') return outfitIcon(LOOK.OUTFITS[i]);",
    `      if (sec.key === 'outfit') return outfitIcon(LOOK.OUTFITS[i]);
      if (sec.key === 'hat') {
        // Small original pictograms, keyed to the existing catalog's geometry
        // categories. Distinguishable while GPU portraits are pending/unavailable;
        // not claims about the actual item's colorway, brand or rare status.
        const silhouettes = {
          none: '<circle cx="32" cy="25" r="17" fill="none"/><path d="M20 37l24-24" fill="none"/>',
          cap: '<path d="M10 29c0-17 21-24 33-13l4 13z"/><path d="M26 29h28l8 7-36-1z" fill="#f0ede0"/>',
          beanie: '<path d="M12 36V22c0-19 40-19 40 0v14z"/><rect x="9" y="29" width="46" height="10" rx="3" fill="#f0ede0"/>',
          bucket: '<path d="M17 8h30l6 26H11z"/><path d="M11 29h42l9 14H2z" fill="#f0ede0"/>',
          'armor-helmet-replica': '<path d="M9 33V21L19 7h26l10 14v12l-9 9-4-12H22l-4 12z"/><path d="M19 19h26v10H19z" fill="#f0ede0"/>',
          'two-line-mesh': '<path d="M9 30C10 7 41 5 47 30z"/><path d="M18 17l4 12M26 14l4 15M24 30h30l7 7H24z" fill="none" stroke="#f0ede0"/>',
          'camo-headphones-suiton': '<path d="M10 29V21C10-1 54-1 54 21v8" fill="none" stroke-width="7"/><rect x="4" y="24" width="15" height="20" rx="5"/><rect x="45" y="24" width="15" height="20" rx="5"/>',
          'ink-black-flap-cap': '<path d="M12 28c0-19 39-24 40 0l3 17-14-2-2-15H25l-2 15H9z"/><path d="M28 27h29l5 7H28z" fill="#f0ede0"/>',
          'goldfish-mask': '<path d="M5 24l7-12 8 9 12-4 12 4 8-9 7 12-10 16-17 6-17-6z"/><circle cx="21" cy="30" r="6" fill="#f0ede0"/><circle cx="43" cy="30" r="6" fill="#f0ede0"/>',
          'samurai-helmet': '<path d="M8 18l6 13V18L23 8 32 20 41 8l9 10v13l6-13 5 20-15 8-5-14H23l-5 14L3 38z"/><path d="M20 22h24v7H20z" fill="#f0ede0"/>',
          'face-goggles': '<path d="M4 21h56l-5 17H9z"/><rect x="10" y="22" width="19" height="12" rx="5" fill="#f0ede0"/><rect x="35" y="22" width="19" height="12" rx="5" fill="#f0ede0"/>',
          'thief-hook': '<path d="M6 34l10-9 3-16 10 7h8l11-7 3 16 7 9-13 8H19z"/><path d="M34 14c6 0 8-8 8-8" fill="none" stroke="#f0ede0"/>',
        };
        const shape = silhouettes[LOOK.HATS[i]];
        if (shape) return \`<svg class="iw-lgear-silhouette" viewBox="0 0 64 50" aria-hidden="true" fill="#23272b" stroke="#151819" stroke-width="2.5" stroke-linejoin="round">\${shape}</svg>\`;
      }`, 'native catalog fallback pictograms');

  change("      this._bind(t, { id: `lt-${sec.key}-${i}`, accept: () => wear(t) });",
    `      if (gearSlot(sec.key)) {
        t.classList.add('iw-lgear-card');
        t.setAttribute('aria-label', optName(sec, i));
        // Rebuilding a menu beneath a stationary pointer fires pointerenter.
        // That must not try on a new item simply because the screen changed.
        // This card owns hover through actual pointermove; keyboard and taps
        // still use the ordinary menu binding.
        t.addEventListener('pointerenter', e => e.stopImmediatePropagation(), { capture: true });
        // The shared pointerenter handler ignores a first hover after idle.
        // A real mouse move over this card must still select the try-on target.
        t.addEventListener('pointermove', e => {
          if (e.pointerType === 'mouse' && this._scr?.el === el && this._focus !== t && (!this._modal || this._modal.contains(t)))
            this._setFocus(t, { sound: true });
        }, { passive: true });
        t.addEventListener('pointerdown', e => { t._gearTouch = e.pointerType === 'touch' || e.pointerType === 'pen'; t._gearCanceled = false; }, { passive: true });
        t.addEventListener('pointercancel', () => { t._gearTouch = false; t._gearCanceled = true; gearTouchArmed = null; }, { passive: true });
      }
      this._bind(t, { id: \`lt-\${sec.key}-\${i}\`, accept: src => wear(t, src) });`, 'tile input');
  change("    const cols = (sec) => (sec.key === '_presets' ? 5 : sec.art === 'portrait' ? (sec.kind === 'body' ? 6 : 8) : 10);",
    "    const cols = (sec) => gearSlot(sec.key) ? 4 : (sec.key === '_presets' ? 5 : sec.art === 'portrait' ? (sec.kind === 'body' ? 6 : 8) : 10);", 'four column catalogue');
  change("      const tab = tabs[tabIdx];\n      gridWrap.classList.toggle('iw-lgrids--character', tab.id === 'hair');",
    `      const tab = tabs[tabIdx], isGear = gearSlot(tab.id);
      el.classList.toggle('iw-locker--gear-catalogue', isGear);
      el.dataset.gearCategory = isGear ? tab.id : '';
      gearActions.hidden = gearPreview.hidden = gearDock.hidden = !isGear;
      spinHint.hidden = isGear;
      if (el.isConnected) syncLockerShowcase();
      gridWrap.classList.toggle('iw-lgrids--character', tab.id === 'hair');`, 'category layout');
  change("        for (let i = 0; i < sec.count; i++) { const t = makeTile(sec, i, tiles.length); tiles.push(t); grid.appendChild(t); }",
    `        const pageCount = Math.max(1, Math.ceil(sec.count / gearPageSize));
        if (isGear) gearPage = clamp(gearPage, 0, pageCount - 1);
        const first = isGear ? gearPage * gearPageSize : 0;
        const last = isGear ? Math.min(sec.count, first + gearPageSize) : sec.count;
        for (let i = first; i < last; i++) { const t = makeTile(sec, i, tiles.length); tiles.push(t); grid.appendChild(t); }
        if (isGear) {
          gearPageText.textContent = (gearPage + 1) + ' / ' + pageCount;
          gearPrev.hidden = gearNext.hidden = pageCount === 1;
          gearPrev.disabled = gearPage === 0; gearNext.disabled = gearPage + 1 === pageCount;
        }`, 'bounded page');
  change("      if (worn) showInfo(worn);\n      requestPortraits();",
    "      if (worn) { showInfo(worn); if (isGear) previewGear(worn); }\n      requestPortraits();", 'candidate on mount');
  change("        if (t._sec.key === 'species') t.setAttribute('aria-pressed', String(selected));",
    "        if (t._sec.key === 'species' || gearSlot(t._sec.key)) t.setAttribute('aria-pressed', String(selected));", 'equipment accessibility');
  change("      if (this._focus && this._focus._sec) showInfo(this._focus);\n      renderSheet();",
    "      if (tiles.includes(this._focus)) showInfo(this._focus);\n      renderSheet();\n      renderGearDock();\n      if (gearCandidate) paintGearPreview(gearCandidate);", 'confirmed dock updates');
  change("      const col = teamColor();", "      if (gearSlot(tabs[tabIdx].id)) return;\n      const col = teamColor();", 'gear catalogue has no portrait requests');
  change("    // ---- actions\n    const apply = (next, cause, fromEl) => {",
    `    // Preview state is independent of the committed LOOK indices. Focus never saves.
    // The showcase stays off on gear tabs; non-equipment tabs retain the original 3D screen.
    const syncLockerShowcase = () => {
      if (!sc) return;
      if (gearSlot(tabs[tabIdx].id)) {
        if (sc.mode != null && sc.hide) safeCall(() => sc.hide());
      } else if (sc.mode !== 'locker' && sc.showLocker) {
        safeCall(() => sc.showLocker(style, teamColor(), this._loadout().weapon, G.teamColors?.[1]));
      }
    };
    const renderGearDock = () => {
      for (const [key, { card, name, icon }] of gearDockCards) {
        const sec = slots[key];
        const label = optName(sec, style[key] | 0);
        name.textContent = label;
        icon.innerHTML = fallbackArt(sec, style[key] | 0);
        card.classList.toggle('is-current', tabs[tabIdx].id === key);
        card.setAttribute('aria-pressed', String(tabs[tabIdx].id === key));
      }
    };
    const paintGearPreview = t => {
      if (!gearSlot(t._sec.key)) return;
      const committed = isOn(t);
      gearPreviewName.textContent = optName(t._sec, t._i);
      gearPreviewState.textContent = committed ? (LANG === 'ja' ? '装備中' : 'EQUIPPED') : (LANG === 'ja' ? '選択中・未装備' : 'SELECTED · NOT EQUIPPED');
      gearPreview.classList.toggle('is-equipped', committed);
      gearEquip.disabled = committed;
      gearPreviewArt.innerHTML = fallbackArt(t._sec, t._i);
    };
    const clearGearPreview = () => {
      gearCandidate?.classList.remove('is-preview');
      gearCandidate = gearTouchArmed = null;
    };
    const previewGear = t => {
      if (!gearSlot(t._sec.key) || !tiles.includes(t)) return;
      if (gearCandidate === t) { paintGearPreview(t); return; }
      gearCandidate?.classList.remove('is-preview');
      gearCandidate = t; gearTouchArmed = null;
      t.classList.add('is-preview');
      paintGearPreview(t);
    };
    const changeGearPage = delta => {
      const sec = slots[tabs[tabIdx].id];
      if (!sec || !gearSlot(sec.key)) return;
      const page = gearPage + delta;
      if (page < 0 || page >= Math.ceil(sec.count / gearPageSize)) return;
      clearGearPreview(); gearPage = page;
      buildTab(delta); this._setFocus(tiles.find(isOn) || tiles[0], { snap: false });
    };

    // ---- actions
    const apply = (next, cause, fromEl) => {`, 'separate candidate lifecycle');
  change("      next = resolve(next);\n      if (same(next, style))",
    "      next = resolve(next);\n      if (!same(next, style)) clearGearPreview();\n      if (same(next, style))", 'commit clears pending previews');
  // A hidden showcase can retain a fading Character for a quick return.
  // Do not mark its unmodified look as current; reopening passes the saved style.
  change("      if (sc && sc.setStyle) safeCall(() => sc.setStyle(style, cause));",
    "      if (!gearSlot(tabs[tabIdx].id) && sc && sc.setStyle) safeCall(() => sc.setStyle(style, cause));", 'preserve actual hidden showcase style');
  change("        if (cause !== 'hair' || tabs[tabIdx].id !== 'hair') requestPortraits();",
    `        if (cause !== 'hair' || tabs[tabIdx].id !== 'hair') requestPortraits();
        if (gearSlot(tabs[tabIdx].id)) {
          const worn = tiles.find(isOn);
          if (worn) { showInfo(worn); previewGear(worn); }
        }`, 'refresh committed candidate');
  change("    const wear = (t) => apply(selectedStyle(t), t._sec.cause, t);",
    `    const wear = (t, src) => {
      if (!gearSlot(t._sec.key)) return apply(selectedStyle(t), t._sec.cause, t);
      if (src === 'mouse' && t._gearCanceled) { t._gearCanceled = false; return false; }
      const touch = src === 'mouse' && t._gearTouch;
      t._gearTouch = false;
      // A first tap selects an equipment card. A second tap or explicit Equip confirms.
      // Mouse click and keyboard/gamepad Accept remain the usual single confirmation.
      if (touch && gearTouchArmed !== t && !isOn(t)) {
        previewGear(t); gearTouchArmed = t; this._sfx('ui_click'); return false;
      }
      return apply(selectedStyle(t), t._sec.cause, t);
    };`, 'touch confirmation');
  change("      if (i === tabIdx && tiles.length) return false;\n      const dirSign",
    "      if (i === tabIdx && tiles.length) return false;\n      clearGearPreview();\n      gearPage = gearSlot(tabs[i].id) ? Math.floor((style[tabs[i].id] | 0) / gearPageSize) : 0;\n      const dirSign", 'category change restores actual wear');
  change("        showInfo(f);\n        if (gridWrap.scrollHeight",
    "        showInfo(f);\n        if (gearSlot(f._sec.key)) previewGear(f);\n        if (gridWrap.scrollHeight", 'focus previews');
  change("        if (sc && sc.showLocker) safeCall(() => sc.showLocker(style, teamColor(), this._loadout().weapon, G.teamColors?.[1]));",
    "        syncLockerShowcase();", 'gear entry bypasses live character');
  change("      destroy: () => {\n        gen++;",
    "      destroy: () => {\n        clearGearPreview();\n        gen++;", 'leaving restores actual wear');
  return code.slice(0, start) + locker + code.slice(end);
}

export function adaptLockerGearCatalog(rel, code) {
  if (rel === 'src/ui/menus.js') return adaptLockerMenu(code);
  return adaptLockerGearCatalogStyle(rel, code);
}
