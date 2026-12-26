import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { createSmoother } from '../runtime/match-smooth.mjs';

const makeActor = () => ({
  alive: true, pos: new THREE.Vector3(), smoothY: 0, netLife: 1, netTp: 1,
  character: { visible: true, root: new THREE.Object3D() },
});

function fixture() {
  const actors = [makeActor(), makeActor()];
  const projectiles = { bombs: [] };
  const smoother = createSmoother({ actors }, projectiles);
  const copy = (a, x, y = 0) => {
    a.pos.set(x, y, 0);
    a.character.root.position.copy(a.pos);
    a.character.root.rotation.y = y / 10;
    a.smoothY = y;
  };
  const record = (tick, x1, x2 = tick, y1 = 0) => {
    copy(actors[0], x1, y1); copy(actors[1], x2);
    smoother.record(tick);
  };
  record(0, 12);
  for (let tick = 0; tick <= 6; tick++) smoother.draw(tick);
  for (let tick = 7; tick <= 10; tick++) { record(tick, 12); smoother.draw(tick); }
  assert(projectiles._viewLag > 2);
  return { actors, projectiles, smoother, record };
}

test('a respawn never renders or follows the previous life, while other actors still interpolate', () => {
  const { actors: [local, other], smoother, record, projectiles } = fixture();
  local.alive = local.character.visible = false;
  record(11, 12);
  smoother.draw(11);
  local.alive = local.character.visible = true;
  local.netLife++; local.netTp++;
  record(12, .9, 12, 4.5);
  const expectedRotation = local.character.root.quaternion.clone();
  smoother.draw(12);
  assert(local.alive && local.character.visible);
  assert.equal(local.pos.x, .9); assert.equal(local.character.root.position.x, .9);
  assert.equal(local.pos.y, 4.5); assert.equal(local.smoothY, 4.5);
  assert(local.character.root.quaternion.angleTo(expectedRotation) < 1e-7);
  assert(other.pos.x < 12 && projectiles._viewLag > 2, 'no global view-delay reset');
  let prev = .9, moved = false;
  for (let tick = 13; tick < 40; tick++) {
    const newest = .9 + (tick - 12) * .1;
    record(tick, newest);
    smoother.draw(tick);
    assert(local.pos.x >= prev - 1e-7 && local.pos.x <= newest + 1e-7, 'no jump ahead and rubber-band');
    moved ||= local.pos.x > prev + 1e-7;
    prev = local.pos.x;
  }
  assert(moved, 'normal interpolation resumes in the new life');
  smoother.settle();
  assert(Math.abs(local.pos.x - 3.6) < 1e-7, 'settle still leaves the final exact current life');
});

test('teleport and same-tick replacement cannot draw the previous place even over a short hop', () => {
  const { actors: [a], smoother, record } = fixture();
  a.netTp++;
  record(10, 12.5); // zero-step sample reuses the newest tick and its storage
  smoother.draw(10);
  assert.equal(a.pos.x, 12.5);
  record(11, 12.6);
  smoother.draw(11);
  assert.equal(a.pos.x, 12.5, 'hold the boundary pose, not the moving newest pose');
});

test('a new actor in the same roster slot never inherits the old body or its pose history', () => {
  const { actors, smoother, record } = fixture();
  const next = actors[0] = makeActor(); // identical numeric epochs, different actor
  next.pos.x = next.character.root.position.x = -3;
  smoother.draw(10.5);
  assert.equal(next.pos.x, -3, 'no older reply may paint the replacement while it is awaiting its first snapshot');
  record(11, -2);
  smoother.draw(11);
  assert.equal(next.pos.x, -2);
  assert.equal(next.character.root.position.x, -2);
});
