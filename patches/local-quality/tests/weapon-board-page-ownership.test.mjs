import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from '../../loading-cache/vendor/acorn.mjs';

const source = readFileSync(new URL('../weapon-board.mjs', import.meta.url), 'utf8');
const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
const statements = ast.body.find(node => node.declaration?.id?.name === 'installWeaponBoard').declaration.body.body;
function declaration(nodes, name) {
  const found = nodes.filter(node => node.type === 'VariableDeclaration' && node.declarations.some(({ id }) => id.name === name));
  assert.equal(found.length, 1, name);
  return source.slice(found[0].start, found[0].end);
}
const makeActions = new Function('cards', 'listed', 'showTile', 'dots', 'prev', 'next', 'el', 'turnTo', `
  ${declaration(ast.body, 'PAGE')}
  let page = 0, pages = 1;
  ${declaration(statements, 'showPage')}
  ${declaration(statements, 'follow')}
  return { follow };
`);

function fixture(size = 161) {
  let changed = 0, read = 0;
  const makeCard = id => {
    let offPage = false;
    return { id, hidden: false,
      get offPage() { return offPage; },
      classList: {
        // In the real DOM remove()/add() write the class attribute; force-
        // toggle makes no write when the final state is already in place.
        remove(name) { assert.equal(name, 'is-offpage'); changed++; offPage = false; },
        add(name) { assert.equal(name, 'is-offpage'); changed++; offPage = true; },
        toggle(name, next) {
          assert.equal(name, 'is-offpage');
          if (offPage !== next) { changed++; offPage = next; }
        },
      },
    };
  };
  const cards = Array.from({ length: size }, (_, i) => makeCard(i));
  let order = [...cards];
  const dots = {
    children: [], get childElementCount() { return this.children.length; },
    replaceChildren(...children) { this.children = children; },
  };
  const prev = {}, next = {};
  let requested = [];
  const { follow } = makeActions(cards, () => {
    read++;
    return order.filter(c => !c.hidden);
  }, card => requested.push(card.id), dots, prev, next, () => {
    const dot = { selected: false, addEventListener() {} };
    dot.classList = { toggle(name, selected) { dot.selected = selected; } };
    return dot;
  }, () => {});
  const step = card => {
    changed = read = 0;
    requested = [];
    follow(card);
    return {
      writes: changed,
      reads: read,
      asked: requested.slice(),
      visible: order.filter(c => !c.hidden && !c.offPage).map(c => c.id),
      page: dots.children.findIndex(dot => dot.selected),
      totalPages: dots.children.length,
      prevDisabled: prev.disabled,
      nextDisabled: next.disabled,
    };
  };
  return { cards, setOrder(next) { order = next; }, makeCard, step };
}
const ids = (start, length) => Array.from({ length }, (_, i) => start + i);

test('focus within a mounted 161-kit page emits no off-page writes and continues existing thumbnail hooks', () => {
  const f = fixture();
  const first = f.step(f.cards[0]);
  assert.deepEqual(first.visible, ids(0, 12));
  assert.deepEqual(first.asked, first.visible);
  for (const selected of [f.cards[1], f.cards[11], f.cards[0], f.cards[0]]) {
    assert.deepEqual(f.step(selected), {
      writes: 0, reads: 1, asked: first.visible, visible: first.visible,
      page: 0, totalPages: 14, prevDisabled: true, nextDisabled: false,
    });
  }
});

test('last page keeps five cards, correctly returns, and writes only visibility that changed', () => {
  const f = fixture();
  f.step(f.cards[0]);
  const final = f.step(f.cards[160]);
  assert.deepEqual(final, {
    writes: 17, reads: 1, asked: ids(156, 5), visible: ids(156, 5), page: 13, totalPages: 14,
    prevDisabled: false, nextDisabled: true,
  });
  assert.equal(f.step(f.cards[156]).writes, 0);
  assert.equal(f.step(f.cards[0]).writes, 17);
});

test('filters, reordered cards, detached cards, and late insertions keep the native page and thumbnail order', () => {
  const f = fixture(37);
  f.step(f.cards[20]);
  f.cards[0].hidden = true;
  f.cards[17].hidden = true;
  const late = f.makeCard('late'), detached = f.cards[30];
  const order = [...f.cards].filter(c => c !== detached).reverse();
  order.push(late);
  f.setOrder(order);
  const result = f.step(f.cards[36]);
  assert.deepEqual(result.visible, order.filter(c => !c.hidden).slice(0, 12).map(c => c.id));
  assert.deepEqual(result.asked, result.visible);
  assert.equal(late.offPage, true, 'late off-page insertion starts hidden');
  assert.equal(f.cards[17].offPage, false, 'class-filtered cards do not retain stale page state');
  assert.equal(detached.offPage, false, 'removed mounted cards clear their old class');
  f.cards[17].hidden = false;
  const reordered = f.step(f.cards[17]);
  const expected = order.filter(c => !c.hidden).slice(12, 24).map(c => c.id);
  assert.equal(reordered.page, 1);
  assert.deepEqual(reordered.visible, expected);
  assert.deepEqual(reordered.asked, expected);
});
