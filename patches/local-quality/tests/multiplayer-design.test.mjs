import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptMultiplayerDesign } from '../multiplayer-design-adapter.mjs';
import { replaceOnce } from '../adapter.mjs';
import { UI_JA } from '../../splatoon3/runtime/ui-strings.mjs';

const raw = fs.readFileSync(new URL('../../../inkwave-public/src/ui/menus.js', import.meta.url), 'utf8');
const built = adaptBuildSource('src/ui/menus.js', raw);

// The real sheet code, cut out of the composed menus and run on a small DOM.
function sheet({ players, boss = false, bots = true, host = true }) {
  const from = built.indexOf('    const renderTouchRoster = () => {'), to = built.indexOf('    const confirmTeamsBtn = ', from);
  assert.ok(from > 0 && to > from);
  const el = (tag, attrs, ...kids) => {
    const vars = {}, node = { tag, attrs: attrs || {}, dataset: { ...(attrs?.data || {}) }, vars, style: { setProperty: (k, v) => { vars[k] = v; } }, children: [],
      appendChild(c) { this.children.push(c); return c; }, replaceChildren(...c) { this.children = c; } };
    node.children.push(...kids.flat(9).filter((k) => k != null));
    return node;
  };
  const roster = el('div'), bound = [], menus = { _focus: null, _binds: new Map(), _bind: (b, o) => { b.dataset.id = o.id; bound.push(o); }, _setFocus() {} };
  const run = new Function('h', 'touchRoster', 'players', 'bossMode', 'isHost', 'lob', 'Ws', 'teamOf', 'weaponIcon', 'GLYPHS', 'SQUID', 'TEAM_LABEL', 'tu', 'S', 'safeCall', 'net', 'confirmTeamsBtn', 'startBtn', 'readyBtn',
    "let rosterSignature = ''; const teamAssignButtons = [];\n" + built.slice(from, to) + '\nrenderTouchRoster();');
  const net = { calls: [], assignTeam(...a) { this.calls.push(a); } };
  run.call(menus, el, roster, () => players, () => boss, () => host, { bots, teamsConfirmed: false }, {}, (p) => (p.team === 1 ? 1 : 0), () => '', { bot: 'bot', plus: 'plus', check: 'check', crown: 'crown', clock: 'clock' }, '', ['ALPHA', 'BRAVO'], (s) => s, {}, (f) => f(), net, {}, {}, {});
  const cls = (name) => roster.children.filter((c) => c.attrs.class.split(' ').includes(name));
  return { rows: cls('iw-lob__member'), heads: cls('iw-lob__teamhead'), seats: cls('iw-lob__seat'), bound, net };
}
const P = (id, team, more = {}) => ({ id, name: id, team, weapon: 'w', ...more });

test('the sheet always shows eight places, four a side, each on its own cell', () => {
  for (const players of [[P('a', 0)], [P('a', 0), P('b', 1), P('c', 1), P('d', 0), P('e', 1)], Array.from({ length: 8 }, (_, i) => P('p' + i, i & 1))]) {
    const s = sheet({ players });
    assert.equal(s.rows.length, players.length); assert.equal(s.rows.length + s.seats.length, 8); assert.equal(s.heads.length, 2);
    const cells = [...s.rows, ...s.seats].map((c) => `${c.vars['--t']}:${c.vars['--i']}`);
    assert.equal(new Set(cells).size, 8);
    for (const c of [...s.rows, ...s.seats]) { assert.ok(c.vars['--i'] < 4); assert.equal(Number(c.dataset.team), c.vars['--t']); }
    assert.deepEqual(s.rows.map((r) => r.vars['--t']), players.map((p) => p.team), 'players keep their order and side');
  }
});
test('a boss room is one squad of eight, without team buttons', () => {
  const s = sheet({ players: [P('a', 0), P('b', 1), P('c', 0)], boss: true });
  assert.equal(s.heads.length, 1); assert.equal(s.seats.length, 5); assert.equal(s.bound.length, 0);
  assert.deepEqual(s.rows.map((r) => r.vars['--i']), [0, 1, 2]);
});
test('a ready host shows the tick, a waiting host the crown; free seats say bot or open', () => {
  const icon = (r) => r.children.find((c) => c.attrs?.class === 'iw-lob__memberstate').children[0].attrs.html;
  const s = sheet({ players: [P('h', 0, { host: true }), P('r', 0, { host: true, ready: true }), P('g', 1)], bots: false });
  assert.deepEqual(s.rows.map(icon), ['crown', 'check', 'clock']);
  assert.equal(s.seats[0].children[1].children[0], 'OPEN');
  assert.equal(sheet({ players: [P('h', 0)] }).seats[0].children[1].children[0], 'BOT');
});
test('host buttons still assign through the session, guests get none', () => {
  const s = sheet({ players: [P('a', 0), P('b', 1)] });
  assert.deepEqual(s.bound.map((b) => b.id), ['team-a-0', 'team-a-1', 'team-b-0', 'team-b-1']);
  s.bound[1].accept(); assert.deepEqual(s.net.calls, [['a', 1]]);
  assert.equal(sheet({ players: [P('a', 0)], host: false }).bound.length, 0);
});
test('a guest in Turf is told the host picks the teams, not that everyone fights the boss', () => {
  assert.match(built, /bossMode\(\) \? 'everyone vs the boss' : 'The host picks the teams'/);
  for (const key of ['The host picks the teams', 'Ready', 'Emote', 'Team', 'Leave', 'Type', 'Letter', 'Join', 'Cancel']) assert.match(UI_JA[key] || '', /[ぁ-んァ-ン一-龠]/, key);
});
test('the layer is applied once and only to its two files', () => {
  assert.equal(adaptMultiplayerDesign('src/ui/hud.js', 'x', replaceOnce), 'x');
  const css = adaptMultiplayerDesign('patches/splatoon3/ui.css', '', replaceOnce);
  assert.throws(() => adaptMultiplayerDesign('patches/splatoon3/ui.css', css, replaceOnce), /applied twice/);
  assert.throws(() => adaptMultiplayerDesign('src/ui/menus.js', built, replaceOnce), /applied twice/);
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
});
