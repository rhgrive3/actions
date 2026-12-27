import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fieldPacker, packActor, packedKeys, packFields, restore, restorePacked } from '../runtime/match-bridge.mjs';
import { packWeaponShot, restoreWeaponRunner, snapshotWeaponRunner } from '../runtime/match-weapon-view.mjs';

class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  get isVector3() { return true; }
  toArray() { return [this.x, this.y, this.z]; }
  fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; }
}
const THREE = { Vector3 };
// The copy these rows replace, verbatim.
function fieldsBefore(source) {
  const out = {};
  for (const key of Object.keys(source || {})) {
    const v = source[key];
    if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) out[key] = v;
    else if (v?.isVector3) out[key] = { xyz: v.toArray() };
  }
  return out;
}
function actorBefore(a) {
  const body = fieldsBefore(a);
  delete body._catalogueCheerPending; delete body._signalUpPending; delete body._workerNice; delete body.specialActive;
  return body;
}
let state = 7;
const random = () => ((state = Math.imul(state, 1103515245) + 12345 >>> 0) / 2 ** 32);
const value = () => {
  const k = Math.floor(random() * 12);
  return [random(), -0, NaN, Infinity, '', 'x', true, false, null, new Vector3(random(), -0, NaN), undefined, [{}, [1, 2, 3], () => 1, Symbol('s'), new Map()][Math.floor(random() * 5)]][k];
};
const names = Array.from({ length: 60 }, (_, i) => (i % 7 ? `k${i}` : `_k${i}`)).concat('_signalUpPending', '_catalogueCheerPending', '_workerNice', 'specialActive', '12', '3');

test('a packed row applies exactly like the copied object it replaces', () => {
  const sources = Array.from({ length: 9 }, () => ({}));
  const before = sources.map(() => ({})), after = sources.map(() => ({}));
  for (let tick = 0; tick < 600; tick++) {
    sources.forEach((source, i) => {
      for (let n = 0; n < 5; n++) source[names[Math.floor(random() * names.length)]] = value();
      if (random() < 0.05) delete source[names[Math.floor(random() * names.length)]];
    });
    // One reply: every row crosses the realm boundary together.
    const wire = structuredClone(sources.map((s, i) => (i % 2 ? packFields(s) : packActor(s))));
    const old = structuredClone(sources.map((s, i) => (i % 2 ? fieldsBefore(s) : actorBefore(s))));
    wire.forEach((row, i) => {
      assert.deepEqual(packedKeys(row.keys), Object.keys(old[i]));
      const vectors = Object.fromEntries(Object.entries(after[i]).filter(([, v]) => v?.isVector3));
      restorePacked(after[i], row, THREE); restore(before[i], old[i], THREE);
      assert.deepEqual(after[i], before[i]);
      assert.deepEqual(Object.keys(after[i]), Object.keys(before[i]));
      for (const [key, v] of Object.entries(vectors)) if (after[i][key]?.isVector3) assert.equal(after[i][key], v, 'vector owners are reused');
    });
  }
});

test('missing owners pack to nothing and unchanged names are shared, not copied', () => {
  for (const none of [null, undefined, 0]) assert.deepEqual(packFields(none), { keys: [], values: [] });
  const make = (n) => ({ a: n, b: 'x', at: new Vector3(n, 0, 0), skip: {} });
  const one = make(1), two = make(2), first = packFields(one).keys;
  assert.equal(packFields(two).keys, first);
  one.a = 9; assert.equal(packFields(one).keys, first);
  one.b = undefined; assert.deepEqual(packFields(one).keys, ['a', 'at']);
  one.b = 'y'; assert.equal(packFields(one).keys, first);
  assert.deepEqual(first, ['a', 'b', 'at'], 'a list already sent is never written again');
  const copy = structuredClone([packFields(one), packFields(two)]);
  assert.equal(copy[0].keys, copy[1].keys, 'structured clone keeps one list for both rows');
});

test('the Worker packs what the page unpacks', () => {
  const read = (name) => fs.readFileSync(new URL(`../runtime/${name}`, import.meta.url), 'utf8');
  const simulation = read('match-simulation.mjs'), view = read('match-view.mjs');
  // Read each receiving function alone: actors() and pose() unpack the same field names.
  const body = (name) => { const start = view.indexOf(`\nfunction ${name}(`); assert.ok(start >= 0, name); return view.slice(start, view.indexOf('\n}\n', start)); };
  for (const [send, where, take] of [
    ['body: packActor(a)', 'actors', 'restorePacked(a, row.body'], ['anim: packFields(a.anim)', 'actors', 'restorePacked(a.anim, row.anim'],
    ['stats: packFields(a.stats)', 'actors', 'restorePacked(a.stats, row.stats'], ['intent: packFields(a.intent)', 'actors', 'restorePacked(a.intent, row.intent'],
    ['runner: snapshotWeaponRunner(a)', 'actors', 'restoreWeaponRunner(a.weaponRunner, row.runner'], ['s3: packFields(a.s3)', 'actors', 'restorePacked(a.s3, row.s3'],
    ['body: packWeaponShot(p)', 'projectiles', 'restorePacked(shot, row.body'], ['anim: packFields(anim)', 'pose', 'restorePacked(a.anim, row.anim'],
  ]) { assert.ok(simulation.includes(send), send); assert.ok(body(where).includes(take), `${where}: ${take}`); }
});

test('typed actor presentation and terminal runner ownership never become generic packed keys', () => {
  const token = {}, actor = {specialActive: token, _workerNice: true, grounded: false};
  const sending = packActor({specialActive: null, _workerNice: false, grounded: true});
  assert.deepEqual(sending.keys, ['grounded']);
  restorePacked(actor, structuredClone(sending), THREE,'specialActive');
  assert.equal(actor.specialActive,token);
  assert.equal(actor._workerNice,true);
  assert.equal(actor.grounded,true);
  // Negative control even if a generic sender includes the otherwise valid null.
  restorePacked(actor, packFields({specialActive:null,grounded:false}), THREE,'specialActive');
  assert.equal(actor.specialActive,token);
  assert.equal(actor.grounded,false);
  const runner = {streaming: true, s3Spin: {}, lockPos: new Vector3(11,12,13)};
  const actorKit = {weapon:{kind:'splatling'}, weaponRunner:runner};
  const target = {lockPos:new Vector3()}, oldPos = target.lockPos;
  const active = () => structuredClone(snapshotWeaponRunner(actorKit));
  assert.ok(!packedKeys(active().keys).includes('_workerSplatlingTerminalFrame'));
  restoreWeaponRunner(target,active(),THREE);
  assert.equal(target._workerSplatlingTerminalFrame,true);
  assert.equal(target.lockPos,oldPos);
  assert.deepEqual(target.lockPos.toArray(),[11,12,13]);
  runner.streaming = false;
  runner._workerSplatlingTerminalFrame = true;  // not Worker authority
  restoreWeaponRunner(target,active(),THREE);
  assert.equal(Object.hasOwn(target,'_workerSplatlingTerminalFrame'),false);
  const shot = packWeaponShot({age:0,s3FireSeed:3,_iwVisualEpoch:99,pos:new Vector3(-0,1,2)});
  assert.deepEqual(shot.keys,['age','pos']);
  assert.equal(shot.values[0],0);
  assert.ok(Object.is(shot.values[1][0],-0));
});

test('a Worker kid is not asked to warm render programs on every tick', () => {
  const simulation = fs.readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
  const character = fs.readFileSync(new URL('../../../inkwave-public/src/game/character.js', import.meta.url), 'utf8');
  // Premises: without a renderer the native warm-up returns before it marks the kid, so the
  // next update asks again; the models it looks up were built just before by init.
  assert.match(character, /if \(!this\._warmed && this\.inWorld && this\._rendered\) this\.warmAll\(\);/);
  assert.match(character, /if \(!renderer \|\| !camera \|\| !target \|\| !renderer\.compileAsync\) return false;\s*const done = this\._warmed =/);
  assert.match(simulation, /prepareKitModels\(THREE, a\);\s*await prepareMatchCaches\(THREE, a, G\);[^;]*a\.character\.warmAll = neverDrawn;/);
  assert.match(simulation, /const neverDrawn = \(\) => false;/);
});

test('large shared name tables survive later edits, eviction and independent decoding', () => {
  const skip = ['local'];
  const pack = fieldPacker(skip);
  skip.length = 0;
  const source = Object.fromEntries(Array.from({ length: 48 }, (_, i) => ['a,"' + i, i]));
  Object.assign(source, { local: 3, pos: new Vector3(-0, 5, Infinity), flag: false, hp: NaN });
  const expected = fieldsBefore(source);
  delete expected.local;
  const packet = structuredClone([pack(source), pack({ ...source, flag: true })]);
  assert.equal(packet[0].keys, packet[1].keys);
  assert.equal(typeof packet[0].keys.json, 'string');
  source.pos.x = 2;
  source.flag = undefined;
  delete source['a,"3'];
  source.newName = null;
  const next = structuredClone(pack(source));
  assert.ok(!packedKeys(next.keys).includes('flag'));
  assert.ok(packedKeys(next.keys).includes('newName'));
  for (let i = 0; i < 1030; i++) packedKeys(pack({ ...source, ['field' + i]: true }).keys);
  const view = {}, reference = {};
  restorePacked(view, packet[0], THREE);
  restore(reference, expected, THREE);
  assert.deepEqual(view, reference);
  assert.equal(Object.is(view.pos.x, -0), true);
  assert.equal(view.flag, false);
  restorePacked(view, packet[1], THREE);
  assert.equal(view.flag, true);
});
