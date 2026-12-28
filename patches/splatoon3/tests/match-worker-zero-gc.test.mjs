import test from 'node:test';
import assert from 'node:assert/strict';
import { restore } from '../runtime/match-bridge.mjs';
import { createPrior, createSmoother } from '../runtime/match-smooth.mjs';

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

test('createPrior() hands over and releases exactly what a Map cleared for every answer did', () => {
  let seed = 11;
  const random = () => (seed = Math.imul(seed, 1103515245) + 12345 & 0x7fffffff) / 0x7fffffff;
  const prior = createPrior('id'), clear = Map.prototype.clear;
  let clears = 0, edits = 0, list = [], next = 0;
  Map.prototype.clear = function () { clears++; return clear.call(this); };
  try {
    for (let answer = 0; answer < 4000; answer++) {
      const edited = answer % 97 === 0; // the list as something else left it
      if (edited && list.length > 2) {
        list.splice(1, 1);
        if (random() < 0.5) list.push({ id: list[0].id }, { id: undefined }, { id: undefined });
      }
      const rows = list.filter(() => random() > 0.1).map(o => o.id);
      for (let i = random() * 4 | 0; i > 0; i--) rows.push(++next);
      if (random() < 0.02) rows.length = 0;
      if (random() < 0.02) rows.reverse();
      if (random() < 0.02 && rows.length) rows.push(rows[0]);
      const old = new Map(list.map(o => [o.id, o]));
      const expected = rows.map(id => { const o = old.get(id); old.delete(id); return o; }), released = [...old.values()];
      if (edited || new Set(list.map(o => o.id)).size !== list.length) edits++;
      prior.begin(list);
      const taken = rows.map(id => prior.take(id)), left = [];
      for (let o; (o = prior.left()) !== undefined;) left.push(o);
      prior.end();
      assert.deepEqual(taken.map(o => o === undefined), expected.map(o => o === undefined));
      taken.forEach((o, i) => assert.equal(o, expected[i]));
      assert.equal(left.length, released.length);
      left.forEach((o, i) => assert.equal(o, released[i]));
      list = taken.map((o, i) => o ?? { id: rows[i] });
    }
  } finally { Map.prototype.clear = clear; }
  assert.ok(clears <= edits && edits < 1000, 'only an edited list starts over');
});

test('the smoother draws shots and bombs that come and go and builds no Map for an answer', () => {
  const at = x => new Vec3(x, 0, 0);
  const actor = { pos: at(0), smoothY: 0, alive: true, character: { visible: true, root: { position: at(0), quaternion: new Quat() } } };
  const projectiles = { bombs: [], list: [], drawTimedShapes() {} };
  const smoother = createSmoother({ actors: [actor] }, projectiles), { set } = Map.prototype;
  let sets = 0;
  Map.prototype.set = function (...args) { sets++; return set.apply(this, args); };
  try {
    for (let tick = 1; tick <= 40; tick++) {
      // The first shot of every answer has ended by the next one.
      if (tick % 3 === 0) projectiles.list.shift();
      projectiles.list.push({ pos: at(tick), start: at(0), age: tick / 60, seed: tick, _workerWallDrop: null });
      projectiles.bombs = tick % 5 ? [{ mesh: { visible: false, position: at(tick) } }] : [];
      for (const shot of projectiles.list) shot.pos.x += 1;
      smoother.record(tick);
      const before = projectiles.list.map(shot => shot.pos.x);
      smoother.draw(tick);
      assert.deepEqual(projectiles.list.map(shot => shot.pos.x), before, 'the real values are put back');
      if (projectiles.bombs.length) assert.equal(projectiles.bombs[0].mesh.visible, true);
    }
  } finally { Map.prototype.set = set; }
  assert.equal(sets, 0);
});
