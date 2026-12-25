import test from 'node:test';
import assert from 'node:assert/strict';
import { restore } from '../runtime/match-bridge.mjs';
import { createSmoother } from '../runtime/match-smooth.mjs';

class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; this.isVector3 = true; }
  fromArray(a) { this.x = a[0]; this.y = a[1]; this.z = a[2]; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new Vec3(this.x, this.y, this.z); }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  lerpVectors(a, b, t) {
    this.x = a.x + (b.x - a.x) * t;
    this.y = a.y + (b.y - a.y) * t;
    this.z = a.z + (b.z - a.z) * t;
    return this;
  }
}
class Quat {
  constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
  copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
  clone() { return new Quat(this.x, this.y, this.z, this.w); }
  slerpQuaternions(a, b, t) {
    this.x = a.x + (b.x - a.x) * t;
    this.y = a.y + (b.y - a.y) * t;
    this.z = a.z + (b.z - a.z) * t;
    this.w = a.w + (b.w - a.w) * t;
    return this;
  }
}

test('restore() reuses existing Vector3 instances and copies primitives bit-exactly', () => {
  const THREE = { Vector3: Vec3 };
  const existing = new Vec3(0, 0, 0);
  const target = { pos: existing, hp: 100 };
  restore(target, { pos: { xyz: [1.25, -2.5, 3.75] }, vel: { xyz: [4, 5, 6] }, hp: 42, alive: false }, THREE);
  assert.equal(target.pos, existing, 'existing Vector3 must be mutated in place');
  assert.deepEqual([target.pos.x, target.pos.y, target.pos.z], [1.25, -2.5, 3.75]);
  assert.deepEqual([target.vel.x, target.vel.y, target.vel.z], [4, 5, 6]);
  assert.equal(target.hp, 42);
  assert.equal(target.alive, false);
});

test('createSmoother() pooled ring buffer preserves exact interpolation across >16 frames', () => {
  const actor = {
    pos: new Vec3(0, 0, 0),
    smoothY: 0,
    alive: true,
    character: { visible: true, root: { position: new Vec3(0, 0, 0), quaternion: new Quat() } },
  };
  const bomb = { mesh: { visible: true, position: new Vec3(0, 1, 0) } };
  const shot = { pos: new Vec3(0, 1, 0), start: new Vec3(0, 1, 0), age: 0, seed: 7, _workerWallDrop: null };
  let drawnShotX = null;
  const projectiles = {
    bombs: [bomb],
    list: [shot],
    drawTimedShapes() { drawnShotX = shot.pos.x; },
  };
  const smoother = createSmoother({ actors: [actor] }, projectiles);

  for (let tick = 1; tick <= 24; tick++) {
    actor.pos.set(tick * 0.5, 0, 0);
    actor.character.root.position.set(tick * 0.5, 0, 0);
    bomb.mesh.position.set(tick * 0.25, 1, 0);
    shot.pos.set(tick * 1.0, 1, 0);
    shot.age = tick / 60;
    smoother.record(tick);
  }
  smoother.draw(24.5);
  assert.ok(Math.abs(actor.pos.x - 11.75) < 1e-6, `expected interpolated actor x ~11.75, got ${actor.pos.x}`);
  assert.ok(Math.abs(bomb.mesh.position.x - 5.875) < 1e-6, `expected interpolated bomb x ~5.875, got ${bomb.mesh.position.x}`);
  assert.ok(Math.abs(drawnShotX - 23.5) < 1e-6, `expected interpolated shot x ~23.5, got ${drawnShotX}`);
  assert.equal(shot.pos.x, 24.0, 'shot.pos must be restored after drawTimedShapes');
});

test('restore() ignores inherited enumerable properties', () => {
  const THREE = { Vector3: Vec3 };
  const proto = { leaked: 'bad' };
  const data = Object.create(proto);
  data.hp = 50;
  const target = { hp: 100 };
  restore(target, data, THREE);
  assert.equal(target.hp, 50);
  assert.equal('leaked' in target, false);
});
