import test from 'node:test';
import assert from 'node:assert/strict';
import { installPortraitWork } from '../portrait-work.mjs';

// The staged portrait queue over a stand-in for Three's counted programs.
function harness(t) {
  const tasks = new Map(), live = new Map(), materials = new Map(), log = [];
  const saved = [globalThis.requestIdleCallback, globalThis.cancelIdleCallback];
  t.after(() => { [globalThis.requestIdleCallback, globalThis.cancelIdleCallback] = saved; });
  let id = 0;
  globalThis.requestIdleCallback = fn => { tasks.set(++id, fn); return id; };
  globalThis.cancelIdleCallback = n => tasks.delete(n);
  const release = program => {
    assert.ok(program.usedTimes > 0, 'released once too often');
    if (--program.usedTimes === 0) { live.delete(program.key); log.push('drop ' + program.key); }
  };
  const acquire = key => {
    if (live.has(key)) live.get(key).usedTimes++;
    else { live.set(key, { key, usedTimes: 1 }); log.push('compile ' + key); }
    return live.get(key);
  };
  class Character {
    constructor({ style }) {
      this.own = style.programs.map(key => ({ key, isShaderMaterial: key === 'raw' }));
      this.root = { traverse: visit => { visit({}); visit({ material: this.own }); } };
    }
    setDance() {}
    update() {}
    dispose() { for (const m of this.own) { materials.get(m)?.programs.forEach(release); materials.delete(m); } }
  }
  class Showcase {
    constructor() {
      Object.assign(this, { CharacterClass: Character, _pq: [], _pcache: new Map(), _warmState: 'done', mode: null, _out: 0,
        _c2: { set: () => ({ clone: () => ({}) }) }, scene: { remove() {} }, _portraitCharacter: { root: {} },
        r: { info: { _iwReleaseProgram: release }, properties: { has: m => materials.has(m), get: m => materials.get(m) } } });
    }
    _portraitStep() {}
    _anim() { return {}; }
    _renderPortrait(req) { return this._renderPortraitRun(req); }
    _renderPortraitRun() {
      for (const m of this._portraitActiveCharacter.own) materials.set(m, { programs: new Map([[m.key, acquire(m.key)]]) });
      return Promise.resolve(null);
    }
    render() {}
    hide() {}
    dispose() {}
  }
  const G = { mode: 'menu', game: { menus: { current: 'loadout' } } };
  installPortraitWork(Showcase, G, canvas => canvas, new Set());
  const showcase = new Showcase();
  let count = 0;
  const draw = async (...programs) => {
    showcase._pq.push({ key: 'p' + ++count, req: { locker: true, size: 128, style: { programs } }, cbs: [() => {}] });
    showcase._portraitStep();
    while (tasks.size) { const [n, fn] = tasks.entries().next().value; tasks.delete(n); fn({ timeRemaining: () => 9 }); }
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };
  return { showcase, G, draw, live, take: () => log.splice(0) };
}

test('the next portrait reuses the programs of the last one, across an equip', async t => {
  const h = harness(t);
  await h.draw('hair', 'iris');
  assert.deepEqual(h.take(), ['compile hair', 'compile iris']);
  h.showcase.hide();                       // equipping on the weapon screen
  await h.draw('hair', 'iris');
  await h.draw('hair', 'iris');
  assert.deepEqual(h.take(), []);
  await h.draw('hair', 'brows');
  assert.deepEqual(h.take(), ['compile brows', 'drop iris'], 'only one portrait is held');
});

test('a battle, a protected screen and disposal let go of the held programs', async t => {
  const h = harness(t);
  await h.draw('hair');
  h.G.game.menus.current = null; h.showcase.hide();
  assert.deepEqual(h.take(), ['compile hair', 'drop hair']);
  await h.draw('hair');
  h.G.mode = 'match'; h.G.match = { state: 'intro' }; h.showcase.render();
  assert.deepEqual(h.take(), ['compile hair', 'drop hair']);
  h.G.mode = 'menu'; h.G.match = null;
  await h.draw('hair'); h.showcase.dispose(); h.showcase.dispose();
  assert.deepEqual(h.take(), ['compile hair', 'drop hair']);
  assert.equal(h.live.size, 0);
});

test('raw shader materials are not held, and a renderer without the hook works as before', async t => {
  const h = harness(t);
  await h.draw('raw');
  assert.deepEqual(h.take(), ['compile raw', 'drop raw']);
  delete h.showcase.r.info._iwReleaseProgram;
  await h.draw('hair');
  assert.deepEqual(h.take(), ['compile hair', 'drop hair']);
});
