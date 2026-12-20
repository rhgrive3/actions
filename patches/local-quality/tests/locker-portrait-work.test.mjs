import test from 'node:test';
import assert from 'node:assert/strict';
import { installPortraitWork } from '../portrait-work.mjs';

test('locker and menu portraits use the selected pack head and keep their separate fallback policies', async (t) => {
  const tasks = new Map(), characters = [], draws = [], finished = [];
  const requestIdle = globalThis.requestIdleCallback, cancelIdle = globalThis.cancelIdleCallback;
  t.after(() => { globalThis.requestIdleCallback = requestIdle; globalThis.cancelIdleCallback = cancelIdle; });
  let id = 0;
  globalThis.requestIdleCallback = fn => { tasks.set(++id, fn); return id; };
  globalThis.cancelIdleCallback = n => tasks.delete(n);
  const drain = () => {
    let cap = 100;
    while (tasks.size && cap-- > 0) {
      const [id, callback] = tasks.entries().next().value;
      tasks.delete(id);
      callback({ didTimeout: true, timeRemaining: () => 9 });
    }
    assert(cap > 0);
  };
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
  class Character {
    constructor(options) {
      this.style = options.style; this.disposed = 0; this.frames = 0; this.root = {};
      characters.push(this);
      this._localOctolingHeadReady = new Promise((resolve, reject) => {
        this.resolve = resolve; this.reject = reject;
      });
    }
    setLod(tier) { this.tier = tier; }
    setDance() {}
    update() { this.frames++; }
    dispose() { this.disposed++; }
  }
  class Showcase {
    constructor() {
      this.CharacterClass = Character;
      this._c2 = { set() { return { clone() { return {}; } }; } };
      this.scene = { remove() {} };
      this._pq = []; this._pcache = new Map(); this._warmState = 'done'; this.mode = 'locker';
      this._portraitCharacter = {};
    }
    _portraitStep() { throw new Error('Unmanaged portrait'); }
    _anim() { return {}; }
    _renderPortrait(req) { return this._renderPortraitRun(req); }
    _renderPortraitRun(req) {
      draws.push([this._portraitActiveCharacter, req]);
      return Promise.resolve({ width: req.size, height: req.size });
    }
    render() {}
    dispose() {}
  }
  installPortraitWork(Showcase, {}, canvas => canvas, new Set(['locker']));
  const showcase = new Showcase();
  const enqueue = (slot, profile = false) => {
    const intent = profile ? { referenceHead: true, size: 128 } : { locker: true, size: 320 };
    const job = { key: slot, req: { ...intent, kind: 'head', style: { species: 'octoling', referenceHair: slot } },
      cbs: [canvas => finished.push(canvas)] };
    showcase._pq.push(job);
    showcase._portraitStep();
    drain();
    return job;
  };

  enqueue('006');
  assert.equal(draws.length, 0);
  assert.equal(characters.length, 1);
  assert.equal(characters[0].tier, 'hero');
  assert.equal(characters[0]._lockerPreview, true);
  showcase._portraitStep();
  drain();
  assert.equal(characters.length, 1);
  characters[0].resolve();
  await flush(); drain(); await flush();
  assert.equal(draws[0][0], characters[0]);
  assert.equal(draws[0][0].style.referenceHair, '006');
  assert.equal(draws[0][0].frames, 14);
  assert.equal(characters[0].disposed, 1);

  const cancelled = enqueue('003');
  cancelled.cbs.length = 0;
  showcase.render();
  assert.equal(characters[1].disposed, 1);
  characters[1].resolve();
  await flush(); drain();
  assert.equal(draws.length, 1);

  enqueue('007');
  characters[2].reject(new Error('Optional pack unavailable'));
  await flush(); drain(); await flush();
  assert.equal(draws.length, 2);
  assert.equal(draws[1][0], characters[2]);
  assert.equal(draws[1][0].style.referenceHair, '007');
  assert.equal(characters[2].disposed, 1);
  assert.equal(finished.length, 2);

  showcase.mode = 'menu';
  enqueue('010', true);
  assert.equal(draws.length, 2, 'wait for the mounted menu head rather than drawing the pooled substitute');
  assert.equal(characters[3].tier, 'game');
  assert.equal(characters[3]._lockerPreview, undefined);
  characters[3].resolve({ mounted: true });
  await flush(); drain(); await flush();
  assert.equal(draws[2][0], characters[3]);
  assert.equal(draws[2][0].style.referenceHair, '010');
  assert.equal(characters[3].disposed, 1);
  assert.deepEqual(finished[2], { width: 128, height: 128 });

  enqueue('011', true);
  characters[4].reject(new Error('Optional pack unavailable'));
  await flush(); drain(); await flush();
  assert.equal(draws.length, 3, 'leave the profile glyph instead of drawing the old head');
  assert.equal(finished[3], null);
  assert.equal(showcase._pcache.has('011'), false);
  assert.equal(characters[4].disposed, 1);

  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers = new Map();
  globalThis.setTimeout = (fn, delay) => {
    const token = 'manual-' + ++id;
    timers.set(token, { fn, delay });
    return token;
  };
  globalThis.clearTimeout = token => timers.delete(token) || realClear(token);
  t.after(() => { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; });
  const tick = delay => {
    const entry = Array.from(timers).find(([, item]) => item.delay === delay);
    assert.ok(entry, 'expected timer: ' + delay);
    timers.delete(entry[0]); entry[1].fn();
  };
  const healthy = enqueue('012', true);
  tick(1200);
  assert.equal(showcase._portraitJob, null, 'slow profile releases the ordinary queue');
  assert.equal(characters[5].disposed, 0, 'still loading the requested model');
  const other = enqueue('013');
  characters[6].resolve({ mounted: true });
  await flush(); drain(); await flush();
  assert.equal(draws.at(-1)[1], other.req, 'unrelated work did not wait for the slow model');
  characters[5].resolve({ mounted: true });
  await flush();
  // Background tabs may run timers long before the next rendering frame.
  if ([...timers.values()].some(item => item.delay === 6800)) tick(6800);
  assert.equal(characters[5].disposed, 0, 'a mounted head survives the load deadline until drawing resumes');
  assert.deepEqual(showcase._pq, [healthy]);
  showcase._portraitStep();
  drain(); await flush();
  assert.equal(draws.at(-1)[0], characters[5], 'render the same mounted model once');
  assert.equal(showcase._pcache.has('012'), true);
  assert.equal(characters[5].disposed, 1);
  assert.equal(characters.length, 7);

  const retired = enqueue('014', true);
  let current = true;
  retired.cbs[0].profilePortraitCurrent = () => current;
  tick(1200);
  current = false;
  characters[7].resolve({ mounted: true });
  await flush(); drain();
  assert.equal(showcase._pq.length, 0, 'do not redraw a retired screen');
  assert.equal(characters[7].disposed, 1);
  assert.equal(showcase._pcache.has('014'), false);

  enqueue('015', true);
  tick(1200); tick(6800);
  characters[8].resolve({ mounted: true });
  await flush(); drain();
  assert.equal(characters[8].disposed, 1, 'bound abandoned loads');
  assert.equal(showcase._pq.length, 0);

  const stale = enqueue('017', true);
  let visible = true;
  stale.cbs[0].profilePortraitCurrent = () => visible;
  tick(1200);
  const loaded = characters.at(-1);
  loaded.resolve({ mounted: true });
  await flush();
  assert.deepEqual(showcase._pq, [stale]);
  visible = false;
  showcase._portraitStep();
  drain(); await flush();
  assert.equal(loaded.disposed, 1, 'leaving the screen still retires a queued mounted head');
  assert.equal(showcase._pcache.has('017'), false);
  assert.equal(showcase._pq.length, 0);

  enqueue('016', true);
  const pending = characters.at(-1);
  tick(1200);
  showcase.dispose();
  pending.resolve({ mounted: true });
  await flush(); drain();
  assert.equal(pending.disposed, 1, 'disposing the showcase also retires late loads');
  assert.equal(showcase._pq.length, 0);
});
