// Detailed results (2026-11-05): a DETAILS button on the result screen opens a
// per-player table. Kills, assists, deaths, specials and turf come from the
// same Actor.stats the existing result rows use; attacks / accuracy / hits /
// damage / subs come from match-insights.mjs. A value this client did not
// simulate (an online remote player's own attacks) is shown as "—".
let deps = { G: null, WEAPONS: {}, isJa: false };
import { summarizeInsights } from './match-insights.mjs';

const T = {
  you: ['YOU', 'あなた'], win: ['WIN', '勝利'], squad: ['Squad', 'チーム'],
  alpha: ['Alpha', 'アルファ'], bravo: ['Bravo', 'ブラボー'],
  details: ['DETAILS', '詳細リザルト'], close: ['Close', 'とじる'], player: ['Player', 'プレイヤー'], weapon: ['Weapon', 'ブキ'],
  kills: ['Splats', 'キル'], assists: ['Assists', 'アシスト'], deaths: ['Deaths', 'デス'], turf: ['Turf', '塗り'],
  attacks: ['Attacks', '攻撃回数'], accuracy: ['Accuracy', '命中率'], hits: ['Hits', '命中数'], damage: ['Damage', '与ダメージ'],
  subs: ['Subs', 'サブ使用'], specials: ['Specials', 'SP使用'],
  note: ['Accuracy = attacks that hit an opponent at least once ÷ attacks. Roller and Brush rolling contact counts toward hits and damage only. "—": no attacks counted or simulated on another device.',
    '命中率＝相手に1回以上当たった攻撃 ÷ 攻撃回数。ローラー・フデの塗り進みでの接触は命中数と与ダメージにのみ含まれます。「—」は集計対象の攻撃なし、または他の端末で処理された値です。'],
};
const tr = k => T[k][deps.isJa ? 1 : 0];

/** Attach `detail` rows to result data (players are built from match.actors in order). */
export function attachResultDetails(data, match = deps.G?.match) {
  const players = data?.players, actors = match?.actors;
  if (!Array.isArray(players) || !Array.isArray(actors)) return data;
  players.forEach((p, i) => {
    const a = actors[i] && actors[i].name === p.name ? actors[i] : actors.find(x => x.name === p.name && x.team === p.team);
    if (a) p.detail = summarizeInsights(a);
  });
  return data;
}

const dash = v => v === null || v === undefined ? '—' : String(v);
export function detailCells(p, weapons = deps.WEAPONS) {
  const d = p.detail || {};
  return [p.name, weapons?.[p.weapon]?.name || p.weapon || '', dash(d.splats ?? p.directSplats ?? p.splats), dash(d.assists ?? p.assists), dash(d.deaths ?? p.deaths),
    dash(p.turf ?? d.turf), dash(d.attacks), d.accuracy == null ? '—' : `${Math.round(d.accuracy * 100)}%`, dash(d.hits), dash(d.damage), dash(d.subs), dash(d.specials ?? p.specials)];
}
export const DETAIL_COLUMNS = ['player', 'weapon', 'kills', 'assists', 'deaths', 'turf', 'attacks', 'accuracy', 'hits', 'damage', 'subs', 'specials'];

export const RESULTS_DETAIL_CSS = `
.iw-results .iw-modal.s3-rdetail-modal {
  position: fixed; padding: calc(var(--sat, 0px) + 12px) calc(var(--sar, 0px) + 12px) calc(var(--sab, 0px) + 12px) calc(var(--sal, 0px) + 12px);
  grid-template: minmax(0, 1fr) / minmax(0, 1fr); background: #080615c9; pointer-events: auto;
}
.iw-modal.s3-rdetail-modal .iw-modal__card {
  width: min(100%, 1120px); max-height: 100%; overflow: hidden; padding: 0;
  display: grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) auto;
  align-items: center; border-radius: 22px 14px 22px 14px; color: #fff;
  background: var(--tex-dots), #231e36; box-shadow: 0 0 0 2px #fff, 0 0 0 7px #100e18, 0 16px 36px #0009;
}
.s3-rdetail-modal .iw-modal__splat { left: 30px; top: -20px; width: 112px; pointer-events: none; }
.s3-rdetail-modal .iw-modal__title { position: relative; text-align: left; margin: 0 22px; font-size: clamp(22px, 3vw, 34px); }
.s3-rdetail-modal .iw-modal__btns { grid-area: 1 / 2; margin: 12px 20px; }
.iw-results .s3-rdetail-modal .iw-btn--modal {
  --bg: #39304d; --fill: #daff47; --fill-ink: #151222; min-width: 100px;
  min-height: 44px; padding: 8px 16px; font-size: 17px; transform: none;
}
.s3-rdetail {
  position: relative; grid-area: 2 / 1 / 3 / -1; align-self: stretch;
  overflow: auto; overscroll-behavior: contain; touch-action: pan-y;
  background: #131122; scrollbar-color: #746a90 #171428; scrollbar-width: thin;
}
.s3-rdetail:focus-visible { outline: 2px solid #daff47; outline-offset: -2px; }
.s3-rdetail table { border-spacing: 0; width: 100%; font-size: clamp(14px, 1.35vw, 17px); font-variant-numeric: tabular-nums; }
.s3-rdetail :is(td, th) { padding: clamp(4px, .7vh, 8px) 6px; text-align: center; font-weight: 700; }
.s3-rdetail th:first-child { text-align: left; padding-left: 20px; }
.s3-rdetail thead th {
  position: sticky; top: 0; z-index: 1; background: #100e1d; color: #d2cde5;
  font-size: clamp(12px, 1.15vw, 14px); padding-block: 10px;
}
.s3-rdetail tbody { --ink: var(--a); }
.s3-rdetail tbody.is-team1 { --ink: var(--b); }
.s3-rdetail th[scope=rowgroup] {
  background: linear-gradient(104deg, #0003, #161226 70%), var(--tex-stripes), var(--ink);
  font-size: 1em; font-weight: 900; text-shadow: 0 1px 3px #000;
  -webkit-text-stroke: 3px #100e1dcc; paint-order: stroke fill;
}
.s3-rdetail tr:nth-child(even) { background-color: #ffffff08; }
.s3-rdetail th[scope=row] { width: 23%; border-left: 5px solid var(--ink); overflow-wrap: anywhere; }
.s3-rdetail small { display: block; color: #c4bdd7; font-size: .78em; font-weight: 500; }
.s3-rdetail tr.is-self { background: color-mix(in srgb, var(--ink) 24%, #171428); }
.s3-rdetail .is-self small { color: #fff; }
.s3-rdetail em {
  display: inline-block; vertical-align: middle; padding: 3px 8px; margin-left: 10px;
  border-radius: 5px; background: #daff47; color: #14111e; font-size: 11px; font-weight: 900;
  text-shadow: none; -webkit-text-stroke: 0; font-style: normal; transform: rotate(-4deg);
}
.s3-rdetail [scope=rowgroup] em { background: #ffdd55; }
.s3-rdetail .is-unmeasured { color: #938ca8; }
.s3-rdetail .has-accuracy { background: linear-gradient(to right, var(--ink) var(--rate), #ffffff24 var(--rate)) center 90% / 70% 3px no-repeat; }
.s3-rdetail__note { margin: 0; padding: 12px 20px; text-align: left; font-size: 12px; line-height: 1.5; color: #c9c2db; background: #211d31; }
@media (max-width: 880px) {
  .s3-rdetail table, .s3-rdetail tbody, .s3-rdetail tr { display: block; }
  .s3-rdetail thead { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
  .s3-rdetail th[scope=rowgroup] { display: block; padding: 7px 12px; font-size: 16px; }
  .s3-rdetail .s3-rdetail__player {
    display: grid; grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 5px 0; padding: 9px 4px; border-left: 4px solid var(--ink); font-size: 15px;
  }
  .s3-rdetail th[scope=row] { width: auto; grid-column: 1 / -1; padding: 0 6px; border: 0; }
  .s3-rdetail small { display: inline; margin-left: 10px; }
  .s3-rdetail td { padding: 2px 0 4px; overflow-wrap: anywhere; }
  .s3-rdetail td::before { content: attr(data-label); display: block; font-size: 11px; color: #c9c2db; margin-bottom: 2px; }
  .s3-rdetail .has-accuracy { background-position-y: bottom; }
  .s3-rdetail-modal .iw-modal__btns { margin: 8px 13px; }
  .s3-rdetail-modal .iw-modal__title { margin: 0 8px 0 14px; }
}
@media (max-width: 380px) {
  .s3-rdetail-modal .iw-modal__title { font-size: 18px; }
  .iw-results .s3-rdetail-modal .iw-btn--modal { min-width: 76px; font-size: 14px; }
  .s3-rdetail td::before { font-size: 10px; }
}
`;

export function buildDetailTable(data) {
  const doc = globalThis.document;
  if (!doc) return null;
  const make = (tag, text) => {
    const el = doc.createElement(tag);
    if (text != null) el.textContent = text;
    return el;
  };
  const wrap = make('div'); wrap.className = 's3-rdetail'; wrap.tabIndex = 0;
  const table = make('table');
  table.setAttribute('aria-label', tr('details'));
  const header = make('thead'), head = make('tr');
  // Stack the weapon under its player so the ten stats keep aligned columns.
  const stats = DETAIL_COLUMNS.slice(2);
  for (const label of [tr('player') + ' / ' + tr('weapon'), ...stats.map(tr)]) {
    const th = make('th', label); th.scope = 'col'; head.append(th);
  }
  header.append(head); table.append(header);
  const players = data.players || [];
  const self = players.find(p => p.isSelf);
  const winner = self && typeof data.win === 'boolean' ? (data.win ? self.team : 1 - self.team) : null;
  const teams = [...new Set(players.map(p => p.team))].sort((a, b) => Number(b === winner) - Number(a === winner));
  for (const team of teams) {
    const body = make('tbody'); body.className = 'is-team' + team;
    const group = make('tr');
    const title = make('th', data.mode === 'boss' ? tr('squad') : data.teamNames?.[team] || tr(team ? 'bravo' : 'alpha'));
    title.scope = 'rowgroup'; title.colSpan = stats.length + 1;
    if (team === winner) title.append(make('em', tr('win')));
    group.append(title); body.append(group);
    const rows = players.filter(p => p.team === team).sort((a, b) => (b.detail?.splats ?? 0) - (a.detail?.splats ?? 0));
    for (const p of rows) {
      const row = make('tr');
      row.className = 's3-rdetail__player' + (p.isSelf ? ' is-self' : '');
      const [name, weapon, ...values] = detailCells(p);
      const player = make('th', name); player.scope = 'row';
      if (p.isSelf) player.append(make('em', tr('you')));
      player.append(make('small', weapon)); row.append(player);
      values.forEach((v, i) => {
        const td = make('td', v); td.dataset.label = tr(stats[i]);
        if (v === '—') td.className = 'is-unmeasured';
        else if (stats[i] === 'accuracy') {
          td.className = 'has-accuracy'; td.style.setProperty('--rate', v);
        }
        row.append(td);
      });
      body.append(row);
    }
    table.append(body);
  }
  const note = make('p', tr('note')); note.className = 's3-rdetail__note';
  wrap.append(table, note);
  return wrap;
}

export function installResultsDetail(Menus, injected = {}) {
  deps = { ...deps, ...injected };
  const P = Menus?.prototype;
  if (!P || P._s3ResultsDetail) return;
  P._s3ResultsDetail = true;
  const show = P.showResults;
  if (typeof show === 'function') P.showResults = function (data, ...rest) { attachResultDetails(data); return show.call(this, data, ...rest); };
  const results = P._scr_results;
  if (typeof results !== 'function') return;
  P._scr_results = function (...args) {
    const scr = results.apply(this, args);
    const data = this._results;
    const btns = scr?.el?.querySelector?.('.iw-res__btns');
    if (!btns || !data?.players?.some(p => p.detail)) return scr;
    const doc = globalThis.document;
    if (doc && !doc.getElementById('s3-rdetail-css')) { const s = doc.createElement('style'); s.id = 's3-rdetail-css'; s.textContent = RESULTS_DETAIL_CSS; doc.head.append(s); }
    const onNav = scr.onNav;
    scr.onNav = dir => {
      const view = this._modal?.querySelector('.s3-rdetail');
      if (view && ['up', 'down', 'tab_prev', 'tab_next'].includes(dir)) {
        const delta = dir.startsWith('tab_') ? view.clientHeight * .8 : 64;
        view.scrollTop += dir === 'up' || dir === 'tab_prev' ? -delta : delta;
        return true;
      }
      return onNav?.call(scr, dir);
    };
    const btn = this._btn({ id: 'result-details', label: tr('details'), cls: 'iw-btn--wide iw-in iw-in--pop s3-rdetail-btn', accept: () => {
      if (this._modal) return;
      this._openModal({ title: tr('details'), buttons: [{ label: tr('close'), accept: () => this._closeModal() }] });
      const modal = this._modal;
      modal.classList.add('s3-rdetail-modal');
      const colors = data.colors || [];
      const css = c => typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : c?.isColor ? '#' + c.getHexString() : String(c);
      if (colors[0] != null) modal.style.setProperty('--a', css(colors[0]));
      if (colors[1] != null) modal.style.setProperty('--b', css(colors[1]));
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', tr('details'));
      const view = buildDetailTable(data);
      modal.querySelector('.iw-modal__btns').before(view);
      view.focus({ preventScroll: true });
      modal._onClose = () => btn.focus({ preventScroll: true });
      modal._onBack = () => this._closeModal();
    } });
    btns.prepend(btn);
    return scr;
  };
}
