import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDetailTable, detailCells, installResultsDetail } from '../runtime/results-detail.mjs';

function element(tag) {
  return {
    tag, children: [], dataset: {}, style: { setProperty(key, value) { this[key] = value; } },
    classList: { add() {} },
    append(...nodes) { this.children.push(...nodes); },
    setAttribute(key, value) { this[key] = value; },
    focus() { this.focused = true; },
  };
}
function fixture(t) {
  const previous = globalThis.document;
  globalThis.document = { createElement: element, getElementById: () => true };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  return {
    win: false, teamNames: ['Alpha', 'Bravo'],
    players: [
      { team: 0, name: '<me>', isSelf: true, weapon: 'roller', turf: 724, detail: { splats: 1, attacks: 4, accuracy: .75 } },
      { team: 1, name: 'Peer', weapon: 'brush', detail: { splats: 3, attacks: null } },
      { team: 1, name: 'Bot', weapon: 'charger', detail: { splats: 6 } },
    ],
  };
}

test('details keep scoreboard values, winner first, direct splat ordering and remote unknowns', t => {
  const data = fixture(t), original = structuredClone(data);
  const [table, note] = buildDetailTable(data).children;
  const [header, winning, losing] = table.children;
  assert.equal(header.children[0].children.length, 11);
  assert.equal(winning.children[0].children[0].textContent, 'Bravo');
  assert.equal(winning.children[0].children[0].scope, 'rowgroup');
  assert.equal(winning.children[1].children[0].textContent, 'Bot');
  assert.equal(winning.children[2].children[5].textContent, '—');
  assert.match(note.textContent, /Accuracy/);
  const [player, ...stats] = losing.children[1].children;
  assert.equal(player.scope, 'row');
  assert.equal(player.textContent, '<me>');
  assert.deepEqual(player.children.map(e => e.textContent), ['YOU', 'roller']);
  assert.deepEqual(stats.map(td => td.textContent), detailCells(data.players[0]).slice(2));
  assert.equal(stats[5].dataset.label, 'Accuracy');
  assert.equal(stats[5].style['--rate'], '75%');
  assert.deepEqual(data, original);
});

test('details trap only scroll directions, retain the result controls and restore focus on close', t => {
  const data = fixture(t);
  let button, view;
  class Menus {
    _results = data;
    _btn(opts) { return { ...element('button'), ...opts }; }
    _scr_results() { return { el: { querySelector: () => ({ prepend(btn) { button = btn; } }) }, onNav: dir => dir }; }
    _openModal() {
      this._modal = element('div');
      this._modal.querySelector = selector => selector === '.s3-rdetail' ? view : { before(node) { view = node; } };
    }
    _closeModal() { this._modal._onClose(); this._modal = null; }
  }
  installResultsDetail(Menus, { isJa: true });
  const menus = new Menus(), screen = menus._scr_results();
  assert.equal(screen.onNav('down'), 'down');
  button.accept();
  assert.equal(menus._modal.role, 'dialog');
  assert.equal(menus._modal['aria-label'], '詳細リザルト');
  assert.equal(view.focused, true);
  view.scrollTop = 0; view.clientHeight = 300;
  assert.equal(screen.onNav('down'), true);
  assert.equal(view.scrollTop, 64);
  assert.equal(screen.onNav('tab_next'), true);
  assert.equal(view.scrollTop, 304);
  assert.equal(screen.onNav('back'), 'back');
  menus._modal._onBack();
  assert.equal(button.focused, true);
  assert.equal(screen.onNav('down'), 'down');
});
