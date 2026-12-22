// Weapon screen sort order (desktop): class, sub weapon or special weapon, as Splatoon 3 offers.
// Class order is the catalogue's own, with the class tabs of splatoon3/runtime/menu-layout.mjs left
// in charge. The kit orders regroup the same cards and swap in a tab row of their own. Presentation
// only: the cards, their focus ids and equipping stay with their native owners.
import { isJa } from '../../src/i18n.js';
import { SUB, SPECIALS } from '../../src/config.js';
import { SUB_ICONS, SPECIAL_ICONS } from '../../src/ui/ui-icons.js';
import { keepInView } from '../splatoon3/runtime/menu-layout.mjs';

const L = (en, ja) => (isJa ? ja : en);
const ORDERS = [['class', L('Class', 'ブキ種')], ['sub', L('Sub', 'サブ')], ['special', L('Special', 'スペシャル')]];
const TABLES = { sub: [SUB, SUB_ICONS, 'bomb'], special: [SPECIALS, SPECIAL_ICONS, ''] };

const button = (className, text) => {
  const b = document.createElement('button');
  b.type = 'button'; b.tabIndex = -1; b.className = className;
  if (text) b.textContent = text;
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
};

export function installWeaponSort(menus, scr, weapons) {
  const el = scr.el, label = el.querySelector('.iw-loadout__body .iw-seclabel');
  const classBar = el.querySelector('.s3-wfilter'), grid = el.querySelector('.iw-wgrid');
  if (!label || !classBar || !grid || document.documentElement.classList.contains('iw-touch')) return false;
  const cards = [...grid.querySelectorAll('.iw-wcard')].filter((c) => c._wid);
  let order = 'class', kitBar = null, groups = [], group = 'all';

  const focusVisible = () => {
    let f = menus._focus;
    if (!f?._wid) return;
    if (f.hidden) f = cards.find((c) => !c.hidden && c.classList.contains('is-equipped')) || [...grid.children].find((c) => c._wid && !c.hidden);
    // moving cards drops the browser's own focus: hand it back to the same weapon
    if (f) { menus._setFocus(f, { snap: true }); keepInView(f, grid, { smooth: false }); }
  };
  const setGroup = (id) => {
    group = id;
    for (const t of kitBar.children) { const on = t.dataset.group === id; t.classList.toggle('is-sel', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); if (on) t.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }
    for (const c of cards) c.hidden = id !== 'all' && weapons[c._wid]?.[order] !== id;
    grid.scrollTop = 0;
    menus._sfx?.('ui_toggle');
    focusVisible();
  };
  const tab = (id, name, count, icon) => {
    const b = button('s3-wfilter__tab' + (icon ? ' has-icon' : ''));
    b.dataset.group = id; b.setAttribute('role', 'tab');
    const text = document.createElement('span'); text.textContent = name;
    const n = document.createElement('small'); n.textContent = String(count);
    if (icon) { const i = document.createElement('i'); i.innerHTML = icon; b.title = name; b.setAttribute('aria-label', name); b.append(i); }
    b.append(text, n);
    b.addEventListener('click', () => setGroup(id));
    return b;
  };

  const switches = ORDERS.map(([id, text]) => {
    const b = button('s3-wsort__btn', text);
    b.dataset.sort = id;
    b.addEventListener('click', () => setOrder(id));
    return b;
  });
  const mark = () => { for (const b of switches) { const on = b.dataset.sort === order; b.classList.toggle('is-sel', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); } };
  const setOrder = (id) => {
    if (id === order) return;
    if (order === 'class') classBar.querySelector('[data-cat="all"]')?.click();   // drop the class filter first
    order = id; mark();
    kitBar?.remove(); kitBar = null;
    classBar.hidden = id !== 'class';
    if (id === 'class') {
      for (const c of cards) c.hidden = false;
      grid.append(...cards);
      menus._sfx?.('ui_toggle');
      focusVisible();
      return;
    }
    const [table, icons, fallback] = TABLES[id];
    const kitOf = (c) => weapons[c._wid]?.[id];
    groups = Object.keys(table).filter((k) => cards.some((c) => kitOf(c) === k));
    const rank = (c) => { const i = groups.indexOf(kitOf(c)); return i < 0 ? groups.length : i; };
    grid.append(...cards.map((c, i) => [c, rank(c), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([c]) => c));
    kitBar = document.createElement('div');
    kitBar.className = 's3-wfilter';
    kitBar.setAttribute('role', 'tablist');
    kitBar.append(tab('all', L('ALL', 'すべて'), cards.length), ...groups.map((k) =>
      tab(k, table[k].name || k, cards.filter((c) => kitOf(c) === k).length, icons[k] || icons[fallback] || '')));
    classBar.after(kitBar);
    setGroup('all');
  };

  const row = document.createElement('div');
  row.className = 's3-wsort';
  row.setAttribute('role', 'group'); row.setAttribute('aria-label', L('Sort by', 'ならびかえ'));
  row.append(menus._hint('R', 'X'), ...switches);
  mark();
  label.append(row);

  const onNav = scr.onNav;
  scr.onNav = (dir) => {
    if (dir === 'alt') { setOrder(ORDERS[(ORDERS.findIndex(([id]) => id === order) + 1) % ORDERS.length][0]); return true; }
    if (order !== 'class' && (dir === 'tab_prev' || dir === 'tab_next')) {
      const ids = ['all', ...groups];
      setGroup(ids[(ids.indexOf(group) + (dir === 'tab_next' ? 1 : -1) + ids.length) % ids.length]);
      return true;
    }
    return onNav ? onNav(dir) : false;
  };
  return true;
}
