import test from 'node:test';
import assert from 'node:assert/strict';
import { installPortraitWork } from '../portrait-work.mjs';
import { beginLocalOctolingHead, registerLocalReferenceHeadInstaller } from '../../../inkwave-public/src/game/octoling-local-model.js';

test('timeout and transient failures fall back without poisoning cache or blocking the next portrait', async t => {
  const idle = new Map(), timers = new Map(), actors = [], drawn = [];
  for (const name of ['requestIdleCallback','cancelIdleCallback','setTimeout','clearTimeout']) {
    const original = globalThis[name];
    t.after(() => { globalThis[name] = original; });
  }
  let id = 0;
  globalThis.requestIdleCallback = fn => (idle.set(++id, fn), id);
  globalThis.cancelIdleCallback = n => idle.delete(n);
  globalThis.setTimeout = (fn, ms) => (timers.set(++id, {fn,ms}), id);
  globalThis.clearTimeout = n => timers.delete(n);
  const drain = async () => {
    for (let i = 0; i < 60; i++) {
      for (const [n, fn] of idle) { idle.delete(n); fn({didTimeout:true,timeRemaining:()=>9}); }
      await Promise.resolve();
      if (!idle.size) { await Promise.resolve(); if (!idle.size) break; }
    }
  };
  class Character {
    constructor({style}) {
      this.style = style; this.root = {}; this.disposed = 0;
      this._localOctolingHeadReady = new Promise((ok,bad) => { this.ok = ok; this.bad = bad; });
      actors.push(this);
    }
    setDance() {}
    update() {}
    dispose() { this.disposed++; }
  }
  class Showcase {
    constructor() {
      this.mode='locker'; this._warmState='done'; this._portraitCharacter={}; this._pq=[]; this._pcache=new Map();
      this._c2={ set:()=>({clone:()=>({})}) }; this.CharacterClass=Character; this.scene={remove(){}};
    }
    _anim(){return {};}
    _renderPortrait(req){return this._renderPortraitRun(req);}
    _renderPortraitRun(){
      drawn.push(this._portraitActiveCharacter);
      return {width:320,height:320};
    }
    render(){}
    dispose(){}
  }
  installPortraitWork(Showcase, {}, c=>({...c}), new Set(['locker']));
  const show = new Showcase(), results = [];
  const push = key => {
    const job = {key,cbs:[c=>results.push([key,c?.width])],req:{locker:true,size:320,kind:'head',style:{referenceHair:key}}};
    show._pq.push(job);
    return job;
  };
  push('slow'); push('next');
  show._portraitStep(); await drain();
  assert.equal(drawn.length, 0);
  const [timeout] = [...timers.values()];
  assert.ok(timeout && timeout.ms > 0 && timeout.ms <= 1500, 'a stalled archive must have a bounded wait');
  timeout.fn(); await drain();
  assert.equal(actors[0]._skipLocalReferenceHead, true);
  assert.equal(actors[0].disposed, 1);
  assert.ok(!show._pcache.has('slow'));
  show._portraitStep(); await drain();
  actors[0].ok({group:{}});
  await drain();
  assert.equal(drawn.length,1, 'late completion cannot restart the old job');
  actors[1].ok({group:{}}); await drain();
  assert.ok(show._pcache.has('next'));
  push('slow'); show._portraitStep(); await drain();
  actors[2].bad(new Error('temporary offline failure')); await drain();
  assert.ok(!show._pcache.has('slow'));
  push('slow'); show._portraitStep(); await drain();
  actors[3].ok({group:{}}); await drain();
  assert.ok(show._pcache.has('slow'), 'a fresh request can obtain the actual archive');
  const cancelled = push('cancelled');
  show._portraitStep(); await drain();
  cancelled.cbs.length = 0; show.render();
  assert.equal(timers.size, 0, 'cancellation clears its own timer');
  actors[4].ok({group:{}}); await drain();
  assert.equal(actors[4].disposed,1);
  assert.deepEqual(results,[['slow',320],['next',320],['slow',320],['slow',320]]);
});

test('a pooled character marked native before the registry microtask never requests its old style', async () => {
  let starts = 0;
  registerLocalReferenceHeadInstaller('octoling', () => { starts++; return {group:{}}; });
  const actor = {style:{species:'octoling'}};
  const ready = beginLocalOctolingHead(actor);
  actor._skipLocalReferenceHead = true;
  await ready;
  assert.equal(starts,0);
});
