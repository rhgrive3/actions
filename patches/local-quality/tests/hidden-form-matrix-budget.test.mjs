import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installHiddenFormMatrixBudget } from '../hidden-form-matrix-budget.mjs';

const G = { scene: null };
class Character {
  constructor() {
    this.root = new THREE.Group(); this.model = new THREE.Group();
    this.kid = new THREE.Group(); this.squidRoot = new THREE.Group();
    this.root.add(this.model); this.model.add(this.kid, this.squidRoot);
    this.head = new THREE.Bone(); this.tentacle = new THREE.Bone();
    this.kid.add(this.head); this.squidRoot.add(this.tentacle);
  }
  update(dt, state) { this.lastUpdate = [dt, state]; return state; }
  dispose() { this.root.removeFromParent(); return 'disposed'; }
}
// Reproduce the existing production composer dedup contract before installing.
const originalSceneUpdate = THREE.Scene.prototype.updateMatrixWorld;
THREE.Scene.prototype.updateMatrixWorld = function (force) {
  if (this._iwComposerPass && this._iwComposerWorldReady && !force && !this.matrixWorldNeedsUpdate) return;
  originalSceneUpdate.call(this, force);
  if (this._iwComposerPass) this._iwComposerWorldReady = true;
};
assert.equal(installHiddenFormMatrixBudget({ Character }, G, THREE), true);
assert.equal(installHiddenFormMatrixBudget({ Character }, G, THREE), false);
function setup() {
  G.scene = new THREE.Scene();
  const ch = new Character(); G.scene.add(ch.root); ch.update(0, {});
  G.scene.updateMatrixWorld(true); return ch;
}
function composer(scene, fn) {
  scene._iwComposerPass = true; scene._iwComposerWorldReady = false;
  try { return fn(); }
  finally { scene._iwComposerPass = false; scene._iwComposerWorldReady = false; }
}
const x = o => o.matrixWorld.elements[12];

test('skip exactly the hidden form; both forms visible during transition remain current', () => {
  const c = setup(); c.kid.visible = false; c.root.position.x = 3;
  composer(G.scene, () => G.scene.updateMatrixWorld());
  assert.equal(x(c.head), 0); assert.equal(x(c.tentacle), 3);
  c.kid.visible = true; c.squidRoot.visible = false; c.root.position.x = 4;
  composer(G.scene, () => G.scene.updateMatrixWorld());
  assert.equal(x(c.head), 4); assert.equal(x(c.tentacle), 3);
  c.squidRoot.visible = true; c.root.position.x = 5;
  composer(G.scene, () => G.scene.updateMatrixWorld());
  assert.equal(x(c.head), 5); assert.equal(x(c.tentacle), 5);
  c.dispose();
});

test('reveal within deduplicated composer pass refreshes world transforms immediately', () => {
  const c = setup(); c.kid.visible = false; c.root.position.x = 7; c.kid.position.x = 2;
  composer(G.scene, () => {
    G.scene.updateMatrixWorld(); assert.equal(x(c.head), 0);
    c.kid.visible = true; G.scene.updateMatrixWorld();
    assert.equal(x(c.head), 9);
  }); c.dispose();
});

test('explicit matrix traversal and world queries stay native even for hidden nodes', () => {
  const c = setup(); c.kid.visible = false; c.root.position.x = 2;
  composer(G.scene, () => G.scene.updateMatrixWorld());
  assert.equal(c.head.getWorldPosition(new THREE.Vector3()).x, 2);
  c.root.position.x = 6; G.scene.updateMatrixWorld(); assert.equal(x(c.head), 6);
  c.root.position.x = 8; c.root.updateMatrixWorld(true); assert.equal(x(c.head), 8);
  c.dispose();
});

test('non-game scene, detached character and changed stage use correct ownership', () => {
  const c = setup(), first = G.scene, other = new THREE.Scene();
  c.kid.visible = false; other.add(c.root); c.root.position.x = 4;
  composer(other, () => other.updateMatrixWorld()); assert.equal(x(c.head), 4);
  G.scene = other; c.root.position.x = 5;
  composer(other, () => other.updateMatrixWorld()); assert.equal(x(c.head), 4);
  first.add(c.root); c.root.position.x = 9;
  composer(first, () => first.updateMatrixWorld()); assert.equal(x(c.head), 9);
  c.dispose();
});

test('late actor creation and disposal restore original instance descriptors', () => {
  G.scene = new THREE.Scene(); const c = new Character(), node = c.kid;
  const native = node.updateMatrixWorld, desc = Object.getOwnPropertyDescriptor(node, 'visible');
  c.update(0, {}); assert.equal(node.updateMatrixWorld, native);
  G.scene.add(c.root); const state = {}; assert.equal(c.update(1/60, state), state);
  assert.notEqual(node.updateMatrixWorld, native);
  assert.equal(c.dispose(), 'disposed'); assert.equal(node.updateMatrixWorld, native);
  assert.deepEqual(Object.getOwnPropertyDescriptor(node, 'visible'), desc);
  assert.equal(Object.hasOwn(node, 'updateMatrixWorld'), false);
});

test('replaced form nodes release old wrappers and register new form', () => {
  const c = setup(), old = c.kid, oldHead = c.head;
  c.model.remove(old); c.kid = new THREE.Group(); c.head = new THREE.Bone();
  c.kid.add(c.head); c.model.add(c.kid); c.update(0, {});
  assert.equal(Object.hasOwn(old, 'updateMatrixWorld'), false);
  assert.equal(typeof Object.getOwnPropertyDescriptor(old, 'visible').get, 'undefined');
  c.kid.visible = false; c.root.position.x = 10;
  composer(G.scene, () => G.scene.updateMatrixWorld());
  assert.equal(x(c.head), 0); assert.equal(x(c.tentacle), 10); assert.equal(x(oldHead), 0);
  c.dispose();
});

test('exception in scene propagation restores scope for subsequent explicit updates', () => {
  const c = setup(); c.kid.visible = false; c.root.position.x = 3;
  const bad = new THREE.Group(); bad.updateMatrixWorld = () => { throw new Error('injected'); };
  G.scene.add(bad);
  assert.throws(() => composer(G.scene, () => G.scene.updateMatrixWorld()), /injected/);
  G.scene.remove(bad); c.root.position.x = 8; c.root.updateMatrixWorld(true);
  assert.equal(x(c.head), 8); c.dispose();
});

test('non-configurable form descriptor fails closed', () => {
  G.scene = new THREE.Scene(); const c = new Character();
  Object.defineProperty(c.kid, 'visible', { value: false, writable: true, configurable: false });
  G.scene.add(c.root); c.update(0, {}); c.root.position.x = 12;
  composer(G.scene, () => G.scene.updateMatrixWorld()); assert.equal(x(c.head), 12);
  c.dispose();
});
