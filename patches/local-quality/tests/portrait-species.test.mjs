import test from 'node:test';
import assert from 'node:assert/strict';
import { installPortraitWork } from '../portrait-work.mjs';

for (const primarySpecies of ['inkling', 'octoling']) {
  test(`locker portrait keeps a bounded separate rig per species (warm ${primarySpecies})`, async t => {
    let nextId = 0;
    const pending = new Map(), created = [], removed = [], counts = new Map();
    t.mock.method(globalThis, 'setTimeout', cb => { const id = ++nextId; pending.set(id, cb); return id; });
    t.mock.method(globalThis, 'clearTimeout', id => pending.delete(id));
    class Character {
      constructor({ style }) {
        this.style = style;
        this.swimMeshSpecies = style.species;
        this.root = { species: style.species };
        created.push(this);
      }
      preparePortraitReuse() { this.prepared = true; }
      resetPortraitForRequest({ style }) {
        assert.equal(this.swimMeshSpecies, style.species || 'inkling');
        this.style = style;
      }
      update() { counts.set(this, (counts.get(this) || 0) + 1); }
      dispose() { this.disposed = (this.disposed || 0) + 1; }
    }
    class Showcase {
      _anim() { return {}; }
      _createPortraitCharacter(style) { const c = new Character({ style }); c.preparePortraitReuse(); return c; }
      _renderPortrait(req) { return this._renderPortraitRun(req); }
      _renderPortraitRun({ style }) {
        const rig = this._portraitActiveCharacter;
        assert.equal(rig.swimMeshSpecies, style.species || 'inkling');
        return Promise.resolve({ width: 96, height: 96, species: rig.swimMeshSpecies });
      }
      dispose() {}
    }
    installPortraitWork(Showcase, { game: { mobile: { touch: true } } }, c => ({ ...c }), new Set(['locker']));
    const warm = new Character({ style: { species: primarySpecies } });
    const sc = Object.assign(new Showcase(), {
      mode: 'locker', _warmState: 'done', _portraitCharacter: warm, _pq: [], _pcache: new Map(),
      CharacterClass: Character, color: { clone: () => ({}) }, scene: { remove: root => removed.push(root) },
    });
    const q = async (species, hair) => {
      const style = { ...(species && { species }), hair };
      const key = JSON.stringify(style);
      const delivered = new Promise(resolve => sc._pq.push({ key, req: { style, size: 96 }, cbs: [resolve] }));
      sc._portraitStep();
      while (pending.size) {
        const [id, cb] = pending.entries().next().value;
        pending.delete(id); cb();
      }
      const image = await delivered;
      assert.equal(image.species, species || 'inkling');
    };
    await q(primarySpecies, 3);
    assert.equal(created.length, 1, 'other species is lazily created');
    await q(primarySpecies === 'octoling' ? 'inkling' : 'octoling', 3);
    await q('octoling', 0);
    await q(undefined, 6);
    await q('octoling', 1);
    assert.equal(created.length, 2, 'two species never require a third rig');
    assert.ok(sc._portraitOtherCharacter.prepared);
    assert.equal([...counts.values()].reduce((a, b) => a+b, 0), 5*14);
    assert.equal(sc._pcache.size, 5);
    sc.dispose();
    assert.ok(created.every(c => c.disposed === 1));
    assert.deepEqual(removed, created.map(c => c.root));
    assert.equal(sc._portraitCharacter, null);
    assert.equal(sc._portraitOtherCharacter, null);
  });
}
