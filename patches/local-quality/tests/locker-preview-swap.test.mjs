import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';

const source = adaptBuildSource('src/game/showcase.js',
  readFileSync(new URL('../../../inkwave-public/src/game/showcase.js', import.meta.url), 'utf8'));
function block(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + start.length);
  assert(i >= 0 && j > i, start);
  return source.slice(i, j);
}
const Showcase = new Function('THREE', 'G', 'ZERO_M',
  block('const TAU =', '// ====') + 'return class {\n' +
  block('  _clear() {', '  showResults(') +
  block('  hide() {', '  dispose() {') +
  block('  _pedestalIdleDance() {', '  // a ring of glints') + '}'
)(THREE, {}, new THREE.Matrix4());

function fixture(pack = true) {
  const actors = [];
  class Character {
    static requireWeaponOpponentPalette() {}
    constructor(opts) {
      Object.assign(this, opts);
      this.root = new THREE.Group();
      this.disposals = 0;
      if (pack) this._localOctolingHeadReady = new Promise((resolve, reject) => {
        this.mount = resolve; this.fail = reject;
      });
      actors.push(this);
    }
    trigger() {}
    update() {}
    setDance(name) { this.dance = name; }
    setLod(lod) { this.lod = lod; }
    setColor() {}
    dispose() { this.disposals++; }
  }
  const fx = {clear() {}, crown() {}, ripple() {}};
  const sc = Object.assign(new Showcase(), {
    CharacterClass: Character, scene: new THREE.Scene(), chars: [], ui: {}, decks: [], stageL: {group: new THREE.Group()},
    fxRoot: new THREE.Group(), _tgt: new THREE.Vector3(), color: new THREE.Color(), fx, sparks: fx, confetti: fx,
    contact: {instanceMatrix: {}, setMatrixAt() {}}, emit: {bubble: -100, spark: -100},
    _aimLights() {}, _setColor() {}, _contactAt() {}, _sparkleBurst() {}, _releasePortraitTargets() {},
  });
  sc.showLocker({species: 'inkling'}, sc.color, 'shooter');
  sc.phase = 'pose'; sc.sinceDrag = -100;
  const step = (dt = 1/60) => { sc.t += dt; sc._updateLoadout(dt); };
  return {sc, step, actors};
}

const oct = {species: 'octoling', referenceHair: '006'};
for (const cause of ['hair', 'preset']) test('locker holds the active actor through delayed ' + cause + ' install', async () => {
  const {sc, step, actors} = fixture();
  sc.setStyle(oct, cause);
  for (let i = 0; i < 90; i++) step(1/30);
  const [old, staged] = actors;
  assert.deepEqual(sc.scene.children, [old.root]);
  assert.equal(old.disposals, 0);
  assert.equal(staged.root.parent, null);
  assert.equal(staged.lod, 'hero');
  assert.equal(staged.weaponAppearancePreview, true);
  assert.equal(sc.phase, 'pose');
  staged.mount({slot: '006'}); await Promise.resolve();
  step();
  assert.equal(sc.chars[0], old, 'keep the original anticipation animation');
  for (let i = 0; i < 35; i++) step();
  assert.deepEqual(sc.scene.children, [staged.root]);
  assert.deepEqual(sc.style, oct);
  assert.equal(old.disposals, 1);
  assert.equal(actors.length, 2, 'swap uses the mounted actor');
});

test('retarget and exit release each staged actor once, including a ready dip before the swap', async () => {
  const {sc, step, actors} = fixture();
  sc.setStyle(oct, 'hair'); step();
  sc.setStyle({...oct, referenceHair: '003'}, 'preset'); step();
  actors[1].mount(); await Promise.resolve(); step(.25);
  assert.equal(sc.chars[0], actors[0]);
  actors[2].mount({slot: "003"}); await Promise.resolve(); step(); step(.3);
  assert.equal(sc.phase, 'dip');
  sc.setStyle(oct, 'hair'); step();
  assert.equal(sc.phase, 'pose');
  assert.equal(sc.chars[0]._a.form, 'kid');
  sc.hide();
  actors[3].mount(); await Promise.resolve();
  assert.deepEqual(actors.map(c => c.disposals), [0,1,1,1]);
  assert.equal(sc.lookNext, null);
  assert.equal(sc.look, null);
  assert.deepEqual(sc.scene.children, [actors[0].root]);
});

test('unavailable explicit looks retain the mounted actor, native selections remain usable', async () => {
  for (const pack of [true, false]) {
    const {sc, actors, step} = fixture(pack);
    sc.setStyle(oct, 'hair'); step();
    if (pack) { actors[1].fail(new Error('offline')); await Promise.resolve(); }
    step(); step(.15);
    assert.equal(sc.chars[0], actors[0]);
    assert.equal(actors[1].disposals, 1);
    assert.equal(sc.lookNext, null);
    sc.setStyle({species: 'octoling'}, 'hair'); step();
    if (pack) { actors[2].mount(null); await Promise.resolve(); }
    step(); step(.15);
    assert.equal(sc.chars[0], actors[2]);
  }
});
