// Custom offline matches (owner request 2026-11-05): Bot roster per slot,
// match-wide rule multipliers ("Mutators") and the Boss Battle squad size.
// INKWAVE features; Splatoon 3 has no equivalent offline mode, so nothing here
// is a retail rule. Online rooms, the Practice Range, the title demo and
// replays never read these settings: they apply to offline matches only.
//
// Fairness: Mutators are applied by the gear owner's finalizer to EVERY actor
// of the match (player and Bots alike) and by one damage wrapper for every
// attacker, so no side gets a different rule.
import { G } from '../../../src/core/ctx.js';
import { WEAPONS, WEAPON_ORDER } from '../../../src/config.js';
import { addGearFinalizer } from './gear.mjs';
import { CUSTOM_MATCH_KEY, MAX_PRESETS, MUTATOR_STEPS, NEUTRAL_MUTATORS, normalizeCustomMatch, readCustomMatch, writeCustomMatch, savePreset, loadPreset,
  mutatorsActive, customMatchApplies, applyRoster, activeMutators, setActiveMutators, applyMutatorsToActor, setCustomMatchWeapons } from './custom-match-rules.mjs';
export * from './custom-match-rules.mjs';
import { isJa } from '../../../src/i18n.js';

const workerRules = new WeakMap();
// Match.setup already read and normalized these settings. Do not reread storage
// when the Worker boots, after the page has constructed its actors.
export function workerCustomRules(match) {
  return workerRules.get(match);
}
export function installCustomMatch({ Match, Projectiles }, readRules = () => readCustomMatch()) {
  if (installCustomMatch.done) return;
  installCustomMatch.done = true;
  setCustomMatchWeapons(WEAPONS);
  addGearFinalizer((a, info) => { if (activeMutators() !== NEUTRAL_MUTATORS) applyMutatorsToActor(a, info); });
  const setup = Match.prototype.setup;
  Match.prototype.setup = function (...args) {
    const applies = customMatchApplies(this, G);
    const cfg = applies ? normalizeCustomMatch(readRules(this)) : null;
    if (cfg) workerRules.set(this, { allies: cfg.allies, enemies: cfg.enemies, mutators: cfg.mutators });
    else workerRules.delete(this);
    // Gear equips run inside the native setup (Actor construction): the rule
    // must be active before it, for every actor alike.
    setActiveMutators(applies ? cfg.mutators : null);
    if (applies && this.mode === 'boss' && this.bossCfg && cfg.bossSquad !== this.bossCfg.squad)
      this.bossCfg = Object.freeze({ ...this.bossCfg, squad: cfg.bossSquad });
    const result = setup.apply(this, args);
    this.s3Custom = applies ? { roster: applyRoster(this, cfg), mutators: { ...activeMutators() }, bossSquad: this.mode === 'boss' ? this.bossCfg?.squad : null } : null;
    if (applies && mutatorsActive(cfg.mutators)) for (const a of this.actors) a.s3RefreshGear?.();
    return result;
  };
  // One damage rule for every attacker. An own instance property, replaced on
  // each setup, so no prototype wrapper order matters.
  const P = Projectiles.prototype;
  const prevSetupProjectiles = Match.prototype.setup;
  Match.prototype.setup = function (...args) {
    const result = prevSetupProjectiles.apply(this, args);
    const projectiles = G.projectiles;
    if (projectiles && Object.hasOwn(projectiles, 'applyHit') && projectiles.applyHit.s3Mutator) delete projectiles.applyHit;
    const k = this.s3Custom?.mutators?.damage ?? 1;
    if (projectiles && k !== 1) {
      const wrapped = function (attacker, victim, amount, ...rest) {
        return P.applyHit.call(this, attacker, victim, Number.isFinite(amount) ? amount * k : amount, ...rest);
      };
      wrapped.s3Mutator = k;
      projectiles.applyHit = wrapped;
    }
    const boss = this.boss || (this.mode === 'boss' ? G.boss : null);
    if (boss) applyBossDamageMutator(boss, k);
    if (G.boss && G.boss !== boss) applyBossDamageMutator(G.boss, 1);
    return result;
  };
}

function unwrapMutator(obj, prop) {
  if (!obj || !Object.hasOwn(obj, prop) || !obj[prop]?.s3Mutator) return;
  if (obj[prop].s3Base && obj[prop].s3Base !== Object.getPrototypeOf(obj)?.[prop]) obj[prop] = obj[prop].s3Base;
  else delete obj[prop];
}
function wrapDamageArg(obj, prop, argIndex, k) {
  if (!obj) return;
  unwrapMutator(obj, prop);
  const base = obj[prop];
  if (k === 1 || typeof base !== 'function') return;
  const wrapped = function (...args) {
    if (Number.isFinite(args[argIndex])) args[argIndex] *= k;
    return base.apply(this, args);
  };
  wrapped.s3Mutator = k;
  wrapped.s3Base = base;
  obj[prop] = wrapped;
}
/** Apply (or restore when k === 1) the Custom Match damage multiplier to Boss incoming and outgoing damage paths. */
export function applyBossDamageMutator(boss, k = 1) {
  if (!boss) return;
  const scale = Number.isFinite(k) && k > 0 ? k : 1;
  wrapDamageArg(boss, 'applyDamage', 1, scale);
  wrapDamageArg(boss, '_hitCrab', 2, scale);
  wrapDamageArg(boss.hz, '_damage', 1, scale);
}

// ---------------------------------------------------------------- settings UI
const LABEL = {
  title: ['BOTS & RULES', 'Bot編成・ルール'], allies: ['Allies', '味方'], enemies: ['Opponents', '相手'],
  random: ['Random', 'ランダム'], allRandom: ['All random', '全員ランダム'], save: ['Save preset', 'プリセット保存'],
  load: ['Load preset', 'プリセット読込'], overwritePreset: ['Overwrite preset', 'プリセット上書き保存'],
  presetSlot: ['Preset slot', 'プリセット枠'], presetName: ['Preset', 'プリセット'], presetEmpty: [' (empty)', '（空き）'], none: ['—', '—'], rules: ['Rules (offline only)', 'ルール（オフラインのみ）'],
  ink: ['Ink use', 'インク消費'], damage: ['Damage', 'ダメージ'], speed: ['Move speed', '移動速度'], special: ['Special charge', 'スペシャル増加'],
  squad: ['Boss squad', 'ボス戦の人数'], note: ['Applies to you and every Bot alike.', 'あなたと全Botに同じく適用されます。'],
  open: ['Edit', 'へんしゅう'], close: ['Close', 'とじる'], standard: ['Standard rules', '標準ルール'], custom: ['Custom rules', 'カスタムルール'],
  fixed: ['set', '指定'], allRand: ['All random', '全員ランダム'],
};
const ja = () => isJa === true;
const t = key => LABEL[key][ja() ? 1 : 0];
// Game-UI rows in the menu's own look: every control is a "◀ value ▶" row the
// menu navigation can reach (data-nav via Menus._bind: arrows / pad left-right
// adjust, accept steps or runs) and a finger can tap. Native <select>s were not
// reachable by keyboard or pad (Menus._candidates only walks [data-nav]).
export const CUSTOM_MATCH_CSS = `
.s3-custom { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; text-align: left; gap: 6px; margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,.14); font-size: 13px; line-height: 1.3; }
.s3-cm-head { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 36px; padding: 4px 8px 4px 10px; border-radius: 10px; cursor: pointer; background: rgba(255,255,255,.06); }
.s3-cm-head__t { font-family: 'Titan One', 'IW JP Display', 'Rubik', sans-serif; font-weight: 400; letter-spacing: .03em; white-space: nowrap; }
.s3-cm-head__sum { flex: 1; min-width: 0; font-size: 12px; color: #b9c8d7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: right; }
.s3-cm-head__btn { flex: none; font-size: 12px; font-weight: 800; padding: 3px 10px; border-radius: 999px; background: var(--a, #ff8a14); color: #10170c; }
.s3-cm-body { display: grid; gap: 4px; }
.s3-custom:not(.is-open) .s3-cm-body { display: none; }
.s3-cm-sec { margin: 6px 2px 0; font-size: 12px; font-weight: 800; letter-spacing: .06em; color: #9fb0c2; }
.s3-cm-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 4px 6px; }
.s3-cm-row { display: flex; align-items: center; gap: 6px; min-height: 36px; padding: 2px 4px 2px 10px; border-radius: 10px; background: rgba(8,12,22,.55); box-shadow: inset 0 0 0 1px rgba(255,255,255,.1); min-width: 0; }
.s3-cm-row__label { flex: none; font-size: 12px; color: #c7d2d6; white-space: nowrap; }
.s3-cm-step { flex: 1; min-width: 0; display: flex; align-items: center; gap: 2px; }
.s3-cm-step__val { flex: 1; min-width: 0; text-align: center; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #fff; }
.s3-cm-step__val.is-default { color: #9fb0c2; font-weight: 600; }
.s3-cm-step__btn { flex: none; width: 28px; height: 28px; display: grid; place-items: center; border: 0; padding: 0; border-radius: 8px; font: 800 14px/1 inherit; color: #fff; background: rgba(255,255,255,.1); cursor: pointer; }
.s3-cm-step__btn:hover { background: rgba(255,255,255,.2); }
.s3-cm-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 4px 6px; }
.s3-cm-btn { min-height: 36px; padding: 4px 10px; border: 0; border-radius: 10px; font: 700 13px/1.2 inherit; color: #fff; background: rgba(255,255,255,.12); box-shadow: inset 0 0 0 1px rgba(255,255,255,.16); cursor: pointer; }
.s3-cm-btn:not(:disabled):hover { background: rgba(255,255,255,.2); }
.s3-cm-btn:disabled { opacity: .45; cursor: default; }
.s3-custom .is-focus { background: rgba(255,255,255,.16); box-shadow: inset 0 0 0 2px var(--a, #ff8a14); }
.s3-cm-note { margin: 2px 2px 0; font-size: 12px; color: #9fb0c2; }
.s3-stage-settings .iw-modal__card { max-height: min(92vh, 100%); overflow-y: auto; }
.s3-stage-settings .iw-ss__match > .s3-custom { grid-column: 1 / -1; }
html:not(.iw-touch) .iw-ui:not(.is-touch) .iw-ss__left .iw-ss__match:has(> .s3-custom) { flex: 0 1 auto; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.32) transparent; }
@media (prefers-reduced-motion: no-preference) { .s3-cm-step__val.is-bump { animation: s3-cm-bump .18s ease-out; } }
@keyframes s3-cm-bump { from { transform: scale(1.12); } to { transform: none; } }
`;
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  for (const k of kids.flat()) if (k) e.append(k);
  return e;
}
const weaponOptions = () => [[null, t('random')], ...WEAPON_ORDER.filter(id => WEAPONS[id]).map(id => [id, WEAPONS[id].name])];
const stepOptions = list => list.map(v => [v, `×${v}`]);
/**
 * A "label  ‹ value ›" row. `wrap` cycles past the ends (long weapon lists);
 * otherwise the ends stop (numbers). Returns the row; `ui.bind` hooks it into
 * the menu navigation when the panel lives in a Menus screen.
 */
function stepper({ id, label, options, value, onChange, wrap = false, ui, isDefault = v => v == null }) {
  let idx = Math.max(0, options.findIndex(o => o[0] === value));
  const val = el('span', { class: 's3-cm-step__val' });
  const row = el('div', { class: 's3-cm-row', role: 'group', 'aria-label': label },
    el('span', { class: 's3-cm-row__label', text: label }));
  const show = () => {
    val.textContent = options[idx][1];
    val.classList.toggle('is-default', isDefault(options[idx][0]));
  };
  const set = d => {
    const n = options.length;
    const next = wrap ? (idx + d + n) % n : Math.min(n - 1, Math.max(0, idx + d));
    if (next === idx) { ui?.sfx?.('ui_error'); return false; }
    idx = next; show(); val.classList.remove('is-bump'); void val.offsetWidth; val.classList.add('is-bump');
    ui?.sfx?.('ui_toggle');
    onChange(options[idx][0]);
    return true;
  };
  const arrow = (d, text) => {
    const b = el('button', { type: 'button', class: 's3-cm-step__btn', 'aria-label': `${label} ${d < 0 ? '−' : '+'}`, text });
    // Like Menus._bind buttons: no DOM focus, so Enter/Space stay with the menu navigation.
    b.tabIndex = -1;
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => { e.stopPropagation(); ui?.focus?.(row); set(d); });
    return b;
  };
  row.append(el('span', { class: 's3-cm-step' }, arrow(-1, '‹'), val, arrow(1, '›')));
  show();
  ui?.bind?.(row, { id: `cm-${id}`, type: 'row', adjust: set, accept: () => set(1), click: false });
  return row;
}
function action({ id, label, run, ui }) {
  const b = el('button', { type: 'button', class: 's3-cm-btn', text: label });
  if (ui?.bind) ui.bind(b, { id: `cm-${id}`, accept: () => { ui.sfx?.('ui_click'); run(); } });
  else b.addEventListener('click', run);
  return b;
}
/** One-line summary for the collapsed header. */
export function customMatchSummary(cfg, boss) {
  const slots = [...cfg.allies.slice(0, boss ? Math.max(0, cfg.bossSquad - 1) : 3), ...(boss ? [] : cfg.enemies)];
  const fixed = slots.filter(Boolean).length;
  const roster = fixed ? `${t('fixed')} ${fixed}/${slots.length}` : t('allRand');
  const rules = Object.entries(cfg.mutators).filter(([, v]) => v !== 1).map(([k, v]) => `${t(k)}×${v}`);
  return [boss ? `${t('squad')} ${cfg.bossSquad}` : null, roster, rules.length ? rules.join('・') : t('standard')].filter(Boolean).join(' / ');
}
/** Build the panel into the battle-settings match panel. `mode` is the setup mode. */
export function buildCustomMatchPanel(mode, storage) {
  return buildMenuPanel(mode, storage, null);
}
/**
 * The same panel connected to the menu by installCustomMatchMenus:
 * `ui` = { bind(el, opts), focus(el), focusedId(root), sfx(name) }.
 */
export function buildCustomMatchMenuPanel(mode, storage, ui) {
  return buildMenuPanel(mode, storage, ui);
}
function buildMenuPanel(mode, storage, ui) {
  if (!globalThis.document) return null;
  if (!document.getElementById('s3-custom-css')) document.head.append(el('style', { id: 's3-custom-css', text: CUSTOM_MATCH_CSS }));
  let cfg = readCustomMatch(storage);
  const presetSlots = Array.from({ length: MAX_PRESETS }, (_, i) => i + 1);
  const firstEmptyPreset = () => presetSlots.find(slot => !cfg.presets.some(p => p.slot === slot));
  let presetPick = cfg.presetSlot ?? firstEmptyPreset() ?? 1;
  let open = false;
  const boss = mode === 'boss';
  const root = el('div', { class: 's3-custom', 'data-custom-match': '' });
  let sum = null;
  const save = () => { cfg = writeCustomMatch(cfg, storage); if (sum) sum.textContent = customMatchSummary(cfg, boss); };
  const render = () => {
    // Re-rendering replaces the rows: put the menu focus back on the same row.
    const keep = ui?.focusedId?.(root);
    root.textContent = '';
    root.classList.toggle('is-open', open);
    sum = el('span', { class: 's3-cm-head__sum', text: customMatchSummary(cfg, boss) });
    const toggle = () => { open = !open; render(); };
    const head = el('div', { class: 's3-cm-head', role: 'button', 'aria-expanded': String(open) },
      el('span', { class: 's3-cm-head__t', text: t('title') }), sum,
      el('span', { class: 's3-cm-head__btn', text: open ? t('close') : t('open') }));
    if (ui?.bind) ui.bind(head, { id: 'cm-head', type: 'row', accept: () => { ui.sfx?.('ui_click'); toggle(); } });
    else head.addEventListener('click', toggle);
    const allyCount = boss ? Math.max(0, cfg.bossSquad - 1) : 3;
    const allies = cfg.allies.slice(0, allyCount).map((id, i) => stepper({ id: `ally${i}`, label: `${t('allies')} ${i + 1}`,
      options: weaponOptions(), value: id, wrap: true, ui, onChange: v => { cfg.allies[i] = v; save(); } }));
    const enemies = boss ? [] : cfg.enemies.map((id, i) => stepper({ id: `enemy${i}`, label: `${t('enemies')} ${i + 1}`,
      options: weaponOptions(), value: id, wrap: true, ui, onChange: v => { cfg.enemies[i] = v; save(); } }));
    const squad = boss ? stepper({ id: 'squad', label: t('squad'), options: [1, 2, 3, 4, 5, 6, 7, 8].map(v => [v, String(v)]),
      value: cfg.bossSquad, ui, isDefault: () => false, onChange: v => { cfg.bossSquad = v; save(); render(); } }) : null;
    const rules = ['ink', 'damage', 'speed', 'special'].map(key => stepper({ id: key, label: t(key), options: stepOptions(MUTATOR_STEPS[key]),
      value: cfg.mutators[key], ui, isDefault: v => v === 1, onChange: v => { cfg.mutators[key] = v; save(); } }));
    const occupied = slot => cfg.presets.some(p => p.slot === slot);
    const loadBtn = action({ id: 'preset-load', label: t('load'), ui, run: () => {
      if (!occupied(presetPick)) return;
      cfg = loadPreset(cfg, presetPick); save(); render();
    } });
    const saveBtn = action({ id: 'preset-save', label: t('save'), ui, run: () => {
      const wasOccupied = occupied(presetPick);
      cfg = savePreset(cfg, presetPick);
      if (!wasOccupied) presetPick = firstEmptyPreset() ?? presetPick;
      cfg.presetSlot = presetPick;
      save(); render();
    } });
    const refreshPresetActions = () => {
      const saved = occupied(presetPick);
      loadBtn.disabled = !saved;
      saveBtn.textContent = t(saved ? 'overwritePreset' : 'save');
    };
    const preset = stepper({ id: 'preset', label: t('presetSlot'),
      options: presetSlots.map(slot => [slot, `${t('presetName')} ${slot}${occupied(slot) ? '' : t('presetEmpty')}`]),
      value: presetPick, ui, isDefault: slot => !occupied(slot),
      onChange: slot => { cfg.presetSlot = presetPick = slot; save(); refreshPresetActions(); } });
    refreshPresetActions();
    const actions = el('div', { class: 's3-cm-actions' },
      action({ id: 'all-random', label: t('allRandom'), ui, run: () => { cfg.allies = cfg.allies.map(() => null); cfg.enemies = cfg.enemies.map(() => null); save(); render(); } }),
      saveBtn, loadBtn);
    const body = el('div', { class: 's3-cm-body' },
      squad,
      el('div', { class: 's3-cm-sec', text: `${t('allies')} / ${t('enemies')}` }),
      el('div', { class: 's3-cm-grid' }, allies, enemies),
      preset, actions,
      el('div', { class: 's3-cm-sec', text: t('rules') }),
      el('div', { class: 's3-cm-grid' }, rules),
      el('div', { class: 's3-cm-note', text: t('note') }));
    // Element.append stringifies null into a visible "null" text node; every
    // child here is an element (regression: custom-match.test.mjs
    // "setup panel never renders an absent row as the text \"null\"").
    root.append(head, body);
    if (keep) { const again = root.querySelector(`[data-id="${keep}"]`) || head; ui.focus(again); }
  };
  render();
  return root;
}
/** Scroll `item` into view inside its nearest scrolling ancestor below `stop` (no page/fixed-layer scrolling). */
function keepVisible(item, stop) {
  for (let box = item.parentElement; box && box !== stop; box = box.parentElement) {
    const cs = getComputedStyle(box);
    if (!/(auto|scroll)/.test(cs.overflowY) || box.scrollHeight <= box.clientHeight) continue;
    const r = item.getBoundingClientRect(), b = box.getBoundingClientRect(), pad = 8;
    if (r.top < b.top + pad) box.scrollTop -= b.top + pad - r.top;
    else if (r.bottom > b.bottom - pad) box.scrollTop += r.bottom - (b.bottom - pad);
    return;
  }
}
export function installCustomMatchMenus(Menus) {
  const P = Menus?.prototype, setup = P?._scr_setup;
  if (!setup || P._s3CustomMatchMenus) return;
  P._s3CustomMatchMenus = true;
  P._scr_setup = function (...args) {
    const scr = setup.apply(this, args);
    const panel = scr?.el?.querySelector?.('.iw-ss__match');
    const mode = this._setup?.mode;
    if (panel && !panel.querySelector('[data-custom-match]') && mode !== 'range') {
      const menus = this;
      const ui = {
        bind: (node, opts) => menus._bind(node, opts),
        focus: node => menus._setFocus(node),
        focusedId: root => (menus._focus && root.contains(menus._focus) ? menus._focus.dataset.id : null),
        sfx: name => menus._sfx?.(name),
      };
      const custom = buildCustomMatchMenuPanel(mode, undefined, ui);
      if (custom) {
        panel.append(custom);
        const prevFocus = scr.onFocus;
        scr.onFocus = function (f) {
          if (f && panel.contains(f)) keepVisible(f, scr.el);
          return prevFocus ? prevFocus.call(this, f) : undefined;
        };
        // On touch layouts the dialog owns its own focus chain, including Done.
        // On desktop use DOM order for vertical movement so neither column of
        // the roster grid is skipped; left/right still belong to the steppers.
        const prevNav = scr.onNav;
        const byId = id => scr.el.querySelector(`[data-id="${id}"]`);
        scr.onNav = function (dir) {
          if (!menus._modal && (dir === 'up' || dir === 'down')) {
            const f = menus._focus;
            const rows = [...custom.querySelectorAll('[data-nav]')].filter(e => !e.disabled && e.offsetParent !== null);
            const i = rows.indexOf(f);
            const down = dir === 'down';
            const target = i >= 0
              ? rows[i + (down ? 1 : -1)] ?? byId(down ? 'start' : 'length')
              : down && f && f === byId('length') ? rows[0] : null;
            if (target) { menus._moveFocus(target, dir); return true; }
          }
          return prevNav ? prevNav.call(this, dir) : false;
        };
      }
    }
    return scr;
  };
}
