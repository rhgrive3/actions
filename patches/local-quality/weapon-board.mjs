// Shared weapon screen layout: a paged board of weapon packs on the left, the squidkid under a name
// tape on the right, equipment cards along the bottom. Presentation only: the packs, their focus ids,
// equipping, the class filter, the gear drawer and the locker chip stay with their native owners.
// Cosmetic equipment reuses the board without replacing the weapon selection state.
import { gearPhotoName, setGearArt } from './loadout-gear-art.mjs';
import { t as tr, isJa } from '../../src/i18n.js';
import { splatSVG } from '../../src/ui/ui-util.js';
import { weaponIcon } from '../../src/ui/ui-icons.js';

const L = (en, ja) => (isJa ? ja : en);
const COLS = 4, ROWS = 3, PAGE = COLS * ROWS;
let statsOpen = false;   // kept until the game is reloaded

const el = (tag, className, ...children) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  n.append(...children);
  return n;
};
const art = (path) => `<svg viewBox="0 0 64 48" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${path}</svg>`;
const PIECES = [
  { id: 'head', name: L('Head', 'アタマ'), piece: 1, art: art('<path d="M14 31c-1-17 8-24 18-24s19 7 18 24"/><rect x="9" y="26" width="9" height="15" rx="4" fill="currentColor"/><rect x="46" y="26" width="9" height="15" rx="4" fill="currentColor"/>') },
  { id: 'clothes', name: L('Clothes', 'フク'), piece: 2, art: art('<path d="M24 7 10 13l4 11 6-2v20h24V22l6 2 4-11-14-6c-2 5-14 5-16 0Z"/><path d="M27 27h10M29 33h6"/>') },
  { id: 'shoes', name: L('Shoes', 'クツ'), piece: 3, art: art('<path d="M12 9h15l3 11 17 6c6 2 7 6 7 11H12c-2-9-2-19 0-28Z"/><path d="M12 32h42M31 21l-5 3M36 23l-4 4"/>') },
  { id: 'kit', name: L('Kit', 'セット'), piece: 0, art: art('<circle cx="22" cy="26" r="12"/><path d="M22 14V8h8M40 12l4 9 10 1-7 7 2 10-9-5-9 5"/>') },
];

/** Class tabs carry the class picture; the chosen one also shows its name. All devices. */
export function installClassPictures(root, weapons) {
  const cards = [...root.querySelectorAll('.iw-wgrid .iw-wcard')];
  for (const t of root.querySelectorAll('.s3-wfilter__tab[data-cat]')) {
    const sample = t.dataset.cat !== 'all' && cards.find((c) => c.dataset.cat === t.dataset.cat);
    if (!sample) continue;
    const i = document.createElement('i'); i.innerHTML = weaponIcon(weapons[sample._wid]?.id || sample._wid);
    t.prepend(i); t.classList.add('has-icon'); t.title = t.querySelector('span')?.textContent || '';
    t.setAttribute('aria-label', t.title);
  }
}

function equippedMarks(card, choice) {
  const kit = card.querySelector('.s3-wkit')?.cloneNode(true);
  if (kit && choice?.id === card._wid) {
    const { api, sub, special } = choice;
    const update = (selector, icon, label) => {
      const mark = kit.querySelector(selector);
      if (mark && icon) { mark.innerHTML = icon; mark.title = label || ''; }
    };
    update('.s3-wkit__sub', api.SUB_ICONS?.[sub], api.SUB?.[sub]?.name);
    update('.s3-wkit__sp', api.SPECIAL_ICONS?.[special], api.SPECIALS?.[special]?.name);
  }
  return kit;
}

export function installWeaponBoard(menus, scr, weapons, { makeThumb, refreshHero, showTile }) {
  const root = scr.el, grid = root.querySelector('.iw-wgrid'), body = root.querySelector('.iw-loadout__body');
  if (!grid || !body) return null;
  const cards = [...grid.querySelectorAll('.iw-wcard')].filter((c) => c._wid);
  const isTouch = () => document.documentElement.classList.contains('iw-touch') || !!menus.el?.classList.contains('is-touch');
  let page = 0, pages = 1, equipped = null, lastCard = null;

  // ---- pages of packs
  const listed = () => [...grid.children].filter((c) => c._wid && !c.hidden);
  const dots = el('div', 'iw-wboard__dots');
  dots.setAttribute('aria-hidden', 'true');
  const flip = (dir) => {
    const b = el('button', 'iw-wboard__flip is-' + dir);
    b.type = 'button'; b.tabIndex = -1;
    b.setAttribute('aria-label', dir === 'prev' ? L('Previous page', '前のページ') : L('Next page', '次のページ'));
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => turn(dir === 'prev' ? -1 : 1));
    return b;
  };
  const prev = flip('prev'), next = flip('next');
  const showPage = (p, list) => {
    pages = Math.max(1, Math.ceil(list.length / PAGE));
    page = Math.min(pages - 1, Math.max(0, p));
    const from = page * PAGE;
    const to = Math.min(from + PAGE, list.length);
    // Preserve each card's final visibility without temporarily showing
    // every other page or notifying DOM observers for the unchanged cards.
    const offPage = new Set(list);
    for (let i = from; i < to; i++) offPage.delete(list[i]);
    for (const c of cards) c.classList.toggle('is-offpage', offPage.delete(c));
    // Retain the existing behavior for any cards inserted after mounting.
    for (const c of offPage) c.classList.add('is-offpage');
    if (dots.childElementCount !== pages) {
      dots.replaceChildren(...Array.from({ length: pages }, (_, i) => { const d = el('i'); d.addEventListener('click', () => turnTo(i)); return d; }));
    }
    [...dots.children].forEach((d, i) => d.classList.toggle('is-on', i === page));
    prev.disabled = page === 0; next.disabled = page === pages - 1;
    for (let i = from; i < to; i++) showTile(list[i]);
  };
  const follow = (card) => {
    const list = listed(), i = list.indexOf(card);
    showPage(i < 0 ? 0 : Math.floor(i / PAGE), list);
  };
  // Turn to a page and keep the focus in the same place on it.
  const turnTo = (p, slot = null) => {
    if (p < 0 || p >= pages) return false;
    const list = listed(), at = slot ?? Math.max(0, list.indexOf(menus._focus)) % PAGE;
    const target = list[Math.min(list.length - 1, p * PAGE + at)];
    if (target) menus._setFocus(target, { sound: true });
    return true;
  };
  const turn = (d) => turnTo(page + d);
  let wheelAt = 0;
  const onWheel = (e) => {
    if (isTouch() || Math.abs(e.deltaY) < 4) return;
    e.preventDefault();
    if (performance.now() - wheelAt < 180) return;
    wheelAt = performance.now();
    turn(e.deltaY > 0 ? 1 : -1);
  };
  grid.addEventListener('wheel', onWheel, { passive: false });

  // ---- focused pack: an ink splat behind the weapon, and its name on the tape
  const splat = el('span', 'iw-wsplat iw-noclick');
  splat.innerHTML = splatSVG({ seed: 21, cls: 'iw-fa', r: 52, arms: 11, drops: 6 });
  const tapeName = el('b'), tapeIcon = el('i');
  const tape = el('div', 'iw-wtape', tapeName, tapeIcon);
  tape.setAttribute('aria-hidden', 'true');
  const showName = (id) => {
    const w = weapons[id];
    if (!w) return;
    tapeName.textContent = w.name;
    tape.style.setProperty('--len', String(Math.max(9, [...w.name].reduce((n, ch) => n + (ch.charCodeAt(0) < 256 ? 0.6 : 1), 0))));
    tapeIcon.innerHTML = weaponIcon(w.id || id);
  };

  // ---- equipment cards
  const card = (id, name, accept) => {
    const pic = el('span', 'iw-eqcard__pic'), foot = el('span', 'iw-eqcard__foot');
    const b = el('button', 'iw-eqcard is-' + id, el('span', 'iw-eqcard__name', name), pic, foot);
    menus._bind(b, { id: 'eq-' + id, accept });
    return Object.assign(b, { pic, foot });
  };
  const main = card('main', L('Weapon', 'ブキ'), () => { if (cosmetic) { leaveCosmetic(); return; } const c = cards.find((x) => x._wid === equipped); if (c && !c.hidden) menus._setFocus(c); });
  const thumb = makeThumb(main.pic);
  const showEquipped = (force = false) => {
    const c = cards.find((x) => x.classList.contains('is-equipped'));
    if (!c) {
      if (equipped != null) { equipped = null; main.foot.replaceChildren(); thumb.set(null); }
      return;
    }
    if (c._wid === equipped && !force) return;
    const id = equipped = c._wid;
    const kit = equippedMarks(c, scr._equippedKit);
    main.foot.replaceChildren(...(kit ? [kit] : []));
    main.setAttribute('aria-label', L('Weapon: ', 'ブキ：') + (weapons[id]?.name || ''));
    thumb.set(id);
  };
  const gear = root.querySelector('details.s3-gear');
  const fields = gear ? [gear.querySelector('.s3-catalogue'), ...[...gear.querySelectorAll('fieldset')].filter((f) => !f.classList.contains('s3-catalogue'))] : [];
  let openPiece = -1;
  const closeGear = () => {
    if (openPiece < 0) return;
    openPiece = -1; gear.open = false;
    for (const b of [...pieceCards, abilities]) b.classList.remove('is-open');
  };
  const openGear = (piece, button) => {
    if (openPiece === piece) { closeGear(); return; }
    closeGear();
    openPiece = piece; gear.open = true;
    button.classList.add('is-open');
    if (scr._openGearPiece) {
      gear.classList.toggle('is-kit-only', piece === 0);
      scr._openGearPiece(piece - 1);
    } else {
      fields.forEach((f, i) => f?.classList.toggle('is-otherpiece', i !== piece));
    }
    gear.scrollTop = 0;
    menus._sfx?.('ui_click');
    fields[piece]?.querySelector('select')?.focus({ preventScroll: true });
  };
  const slots = menus._lockerSlots();
  const cosmeticKey = (p) => p.piece === 1 ? 'hat' : 'outfit';
  const cosmeticName = (p, i) => gearPhotoName(p.id, i) || tr(slots[cosmeticKey(p)].names[i] || String(i + 1));
  let cosmetic = null, selected = 0, cosmeticTiles = [], restoreFocus = null, styleChanged = false;
  const originalHidden = new Map();
  let hiddenWeapons = [];
  const gearGrid = el('div', 'iw-wgrid s3-wgrid iw-cosmetic-grid');
  const heading = el('span', 'iw-cosmetic-heading');
  const previewArt = el('span', 'iw-cosmetic-preview-art'), previewState = el('small');
  const preview = el('div', 'iw-cosmetic-preview', previewArt, previewState);
  preview.setAttribute('aria-live', 'polite');
  const equipGear = el('button', 'iw-wside__btn', L('Equip', 'そうび'));
  const abilities = el('button', 'iw-wside__btn', L('Abilities', 'ギアパワー'));
  const cosmeticOnly = [gearGrid, heading, preview, equipGear, abilities];
  cosmeticOnly.forEach(n => { n.dataset.cosmeticOnly = ''; n.hidden = true; });
  const weaponOnly = [grid, ...body.querySelectorAll(':scope > :is(.s3-wfilter, .iw-seclabel, .iw-wd)'), prev, next, dots];
  const setCategory = (p) => {
    const start = !cosmetic;
    closeGear(); if (gear) gear.open = false;
    if (start) {
      restoreFocus = lastCard;
      hiddenWeapons = [...new Set([...weaponOnly, ...body.querySelectorAll(':scope > .s3-wfilter')])];
      for (const n of hiddenWeapons) originalHidden.set(n, n.hidden);
    }
    cosmetic = p;
    root.classList.add('is-gear-board');
    for (const n of hiddenWeapons) { n.dataset.weaponOnly = ''; n.hidden = true; }
    for (const n of cosmeticOnly) n.hidden = false;
    abilities.hidden = !fields[p.piece];
    pieceCards.forEach(b => b.classList.toggle('is-cosmetic-active', b.dataset.id === 'eq-' + p.id));
    heading.textContent = p.name;
    const key = cosmeticKey(p);
    selected = menus._style()[key];
    cosmeticTiles = Array.from({ length: slots[key].count }, (_, i) => {
      const icon = el('span', 'iw-wcard__icon');
      setGearArt(icon, p.id, i);
      const n = el('button', 'iw-wcard', icon, el('span', 'iw-cosmetic-label', cosmeticName(p, i)), el('span', 'iw-wcard__eq', '✓'));
      n._cosmeticIndex = i;
      n.setAttribute('aria-label', cosmeticName(p, i));
      menus._bind(n, { id: 'cosmetic-' + p.id + '-' + i, accept: () => previewGear(i) });
      return n;
    });
    gearGrid.replaceChildren(...cosmeticTiles);
    previewGear(selected, 'reopen');
    menus._setFocus(cosmeticTiles[selected]);
    menus._sfx?.('ui_click');
  };
  const previewGear = (index, retry = 'activate') => {
    if (!cosmetic || !cosmeticTiles[index]) return;
    selected = index;
    const on = menus._style()[cosmeticKey(cosmetic)];
    for (const [i, n] of cosmeticTiles.entries()) {
      n.classList.toggle('is-equipped', i === on);
      n.querySelector('.iw-wcard__eq').style.visibility = i === on ? '' : 'hidden';
      n.setAttribute('aria-pressed', String(i === selected));
    }
    cosmeticTiles[index].prepend(splat);
    tapeName.textContent = cosmeticName(cosmetic, index);
    tape.style.setProperty('--len', String(Math.max(9, [...tapeName.textContent].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? .6 : 1), 0))));
    tapeIcon.innerHTML = cosmetic.art;
    // The same explicit activation can repair this tile as well as the preview.
    // Passive focus and all unrelated tiles keep their current photo state.
    if (retry === 'activate') setGearArt(cosmeticTiles[index].querySelector('.iw-wcard__icon'), cosmetic.id, index, false, retry);
    setGearArt(previewArt, cosmetic.id, index, true, retry);
    const status = index === on ? L('Equipped', 'そうび中') : L('Preview', 'プレビュー');
    previewState.textContent = cosmetic.piece === 1 ? status : status + L(' · Clothes + shoes set', '・フクとクツはセット');
    equipGear.disabled = index === on;
  };
  const leaveCosmetic = () => {
    if (!cosmetic) return false;
    closeGear(); if (gear) gear.open = false;
    cosmetic = null;
    root.classList.remove('is-gear-board');
    for (const n of hiddenWeapons) n.hidden = originalHidden.get(n);
    originalHidden.clear(); hiddenWeapons = [];
    for (const n of cosmeticOnly) n.hidden = true;
    gearGrid.replaceChildren(); cosmeticTiles = [];
    pieceCards.forEach(b => b.classList.remove('is-cosmetic-active'));
    const back = restoreFocus?.isConnected && !restoreFocus.hidden ? restoreFocus : listed()[0];
    if (back) menus._setFocus(back);
    const hero = root.querySelector('.iw-loadout__hero');
    if (styleChanged || !hero?.querySelector('canvas')) {
      styleChanged = false;
      if (hero) {
        delete hero.dataset.weapon;
        for (const canvas of hero.querySelectorAll('canvas')) { canvas.remove(); canvas.width = canvas.height = 0; }
      }
      refreshHero?.(back?._wid || equipped);
    }
    return true;
  };
  menus._bind(equipGear, { id: 'cosmetic-equip', accept: () => {
    if (!cosmetic || equipGear.disabled) return;
    const style = menus._style(), key = cosmeticKey(cosmetic);
    if (style[key] === selected) return;
    menus._saveStyle({ ...style, [key]: selected });
    styleChanged = true;
    pieceCards.forEach(b => b._label());
    previewGear(selected, null); menus._setFocus(cosmeticTiles[selected]); menus._sfx?.('ui_confirm');
  } });
  menus._bind(abilities, { id: 'cosmetic-abilities', accept: () => { if (cosmetic) openGear(cosmetic.piece, abilities); } });
  const pieceCards = PIECES.filter(p => p.piece ? slots[cosmeticKey(p)]?.count : fields[0]).map((p) => {
    const b = card(p.id, p.name, () => {
      if (p.piece) {
        setGearArt(b.pic, p.id, menus._style()[cosmeticKey(p)], false, 'reopen');
        setCategory(p);
      } else { leaveCosmetic(); openGear(p.piece, b); }
    });
    b._label = () => {
      const i = p.piece ? menus._style()[cosmeticKey(p)] : 0;
      const text = p.piece ? cosmeticName(p, i) : L('Sub / special', 'サブ・SP');
      if (p.piece) setGearArt(b.pic, p.id, i); else b.pic.innerHTML = p.art;
      b.foot.replaceChildren(...(p.piece ? [el('span', 'iw-cosmetic-dock-label', text)] : [text]));
      b.setAttribute('aria-label', p.name + L(': ', '：') + text);
    };
    b._label();
    return b;
  });
  if (gear) {
    gear.addEventListener('change', () => { for (const b of pieceCards) b._label(); });
    // the lists keep their own arrow keys; Escape closes the drawer and hands the keys back to the menu
    gear.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || openPiece < 0) return;
      e.preventDefault(); e.stopPropagation();
      document.activeElement?.blur?.();
      closeGear();
    }, true);
    gear.addEventListener('toggle', () => { if (!gear.open) closeGear(); });
  }

  // ---- stats panel switch
  const statsButton = el('button', 'iw-wside__btn', menus._hint('V', null), el('span', '', L('Stats', '性能を見る')));
  const setStats = (on) => {
    if (!on && menus._focus && panel?.contains(menus._focus)) menus._setFocus(statsButton);
    statsOpen = on; root.classList.toggle('has-stats', on); statsButton.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  menus._bind(statsButton, { id: 'weapon-stats', accept: () => { setStats(!statsOpen); menus._sfx?.('ui_toggle'); } });
  const onKey = (e) => {
    if (cosmetic || e.code !== 'KeyV' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || menus._scr !== scr || menus._modal || isTouch()) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '')) return;
    setStats(!statsOpen); menus._sfx?.('ui_toggle');
  };
  window.addEventListener('keydown', onKey);
  const side = el('div', 'iw-wside', el('span', 'iw-wside__hint', menus._hint('Enter', 'A', L('Equip', 'そうび'))), statsButton);
  const backButton = root.querySelector('.iw-backbtn');
  backButton?.append(el('span', 'iw-wback', L('Back', 'もどる')));
  backButton?.addEventListener('click', e => {
    if (openPiece < 0 && !cosmetic) return;
    e.stopImmediatePropagation();
    if (openPiece >= 0) closeGear(); else leaveCosmetic();
  }, true);
  weaponOnly.push(...side.children);
  side.append(equipGear, abilities);

  // turning a page or sorting would replay every pack's staggered entrance
  for (const c of cards) c.classList.remove('iw-in', 'iw-in--pop');
  // and so would opening the stats panel: menu.mjs drops clicks on parts that are still fading in
  const panel = root.querySelector('.iw-wd');
  for (const n of panel ? [panel, ...panel.querySelectorAll('.iw-in')] : []) n.classList.remove('iw-in', 'iw-in--pop', 'iw-in--left', 'iw-in--right', 'iw-in--up');
  body.append(prev, next, dots, gearGrid, heading);
  root.append(preview);
  root.append(tape, el('div', 'iw-eqrow', main, ...pieceCards), side);

  // ---- follow the native owners
  const onFocus = scr.onFocus;
  scr.onFocus = (f) => {
    if (cosmetic && f?._cosmeticIndex != null) { previewGear(f._cosmeticIndex, null); return; }
    onFocus?.(f);
    if (!f?._wid) return;
    lastCard = f;
    follow(f); showName(f._wid); f.prepend(splat);
  };
  const onNav = scr.onNav;
  scr.onNav = (dir) => {
    const f = menus._focus;
    if (dir === 'back' && openPiece >= 0) { closeGear(); return true; }
    if (dir === 'back' && cosmetic) return leaveCosmetic();
    if (cosmetic) return onNav?.(dir) || false;
    if (!isTouch() && f?._wid && ['left', 'right', 'up', 'down'].includes(dir)) {
      const list = listed(), i = list.indexOf(f), slot = i % PAGE, col = slot % COLS, row = Math.floor(slot / COLS);
      const last = Math.min(list.length, (page + 1) * PAGE) - 1;
      let to = null;
      if (dir === 'left') to = col ? i - 1 : page ? i - PAGE + COLS - 1 : null;
      else if (dir === 'right') to = col < COLS - 1 && i < last ? i + 1 : page < pages - 1 ? Math.min(list.length - 1, (page + 1) * PAGE + row * COLS) : null;
      else if (dir === 'up') to = row ? i - COLS : null;
      else if (i + COLS <= last && row < ROWS - 1) to = i + COLS;
      else { menus._moveFocus(main, dir); return true; }
      if (to === null) menus._bump(f, dir); else menus._moveFocus(list[to], dir);
      return true;
    }
    if (!isTouch() && dir === 'up' && f?.closest?.('.iw-eqrow, .iw-loadout__look') && lastCard?.isConnected && !lastCard.hidden) { menus._moveFocus(lastCard, dir); return true; }
    return onNav ? onNav(dir) : false;
  };
  const watch = new MutationObserver((records) => {
    if (records.some((r) => r.type === 'childList' ? r.target === grid : r.attributeName === 'hidden')) follow(menus._focus?._wid ? menus._focus : lastCard);
    showEquipped();
  });
  watch.observe(grid, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });

  const start = menus._focus?._wid ? menus._focus : cards.find((c) => c.classList.contains('is-equipped')) || cards[0];
  if (start) { lastCard = start; follow(start); showName(start._wid); start.prepend(splat); }
  showEquipped(); setStats(statsOpen);
  root.classList.add('has-board');
  const end = () => { thumb.stop(); watch.disconnect(); window.removeEventListener('keydown', onKey); grid.removeEventListener('wheel', onWheel); };
  return Object.assign(end, { showEquipped });
}
