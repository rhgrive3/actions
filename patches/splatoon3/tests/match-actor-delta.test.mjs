import test from 'node:test';
import assert from 'node:assert/strict';
import { createActorFrameEncoder, createActorFrameDecoder } from '../runtime/match-actor-delta.mjs';

const row = (body, stats = {}) => ({
  body, stats, intent: {}, anim: {}, s3: {}, runner: {},
  jump: { phase: 'flight' }, root: [4, 5, 6], spawn: { phase: 'aim' },
});
const frame = (id, actors, first = id) => ({
  type: 'frame', first, id, actors, events: [['pose', { index: 0 }], ['weapon:fire', { id: 2 }]],
  cells: new Uint32Array([3, 2, 1, 1]), atlas: new Float64Array([-1, 3]),
});

test('actor delta restores full snapshots, order and unusual numbers without changing paint or events', () => {
  const encode = createActorFrameEncoder(11), decode = createActorFrameDecoder(11);
  let sent;
  const pass = (message) => {
    const expected = structuredClone(message);
    encode(message);
    sent = structuredClone(message, { transfer: [message.cells.buffer, message.atlas.buffer] });
    const restored = structuredClone(sent);
    decode(restored);
    delete restored.actorSnapshot;
    assert.deepEqual(restored, expected);
    for (let i = 0; i < expected.actors.length; i++) {
      assert.deepEqual(Object.keys(restored.actors[i].body), Object.keys(expected.actors[i].body));
    }
    assert.equal(message.cells.byteLength, 0);
  };
  pass(frame(1, [row({ hp: 100, pos: { xyz: [1, NaN, 0] }, ink: 0, despawn: null })]));
  assert.equal(sent.actorSnapshot.base, 0);
  pass(frame(2, [row({ hp: NaN, pos: { xyz: [1, NaN, -0] }, ink: -0, despawn: null })]));
  assert(Object.is(sent.actors[0].body.ink, -0));
  assert.deepEqual(Object.keys(sent.actors[0].body), ['hp', 'pos', 'ink']);
  assert.equal(sent.actors[0].s3, null);
  // Numbered mailbox frames can cover a range, including an input-only frame.
  pass(frame(5, [row({ pos: { xyz: [1, NaN, -0] }, hp: NaN, ink: -0 })], 3));
  assert.equal(sent.actorSnapshot.base, 2);
  assert(Array.isArray(sent.actors[0].body));
  pass(frame(6, [row({ pos: 8, hp: NaN, ink: -0, despawn: null })]));
  pass(frame(7, [row({ pos: 8, hp: NaN, ink: -0, despawn: null }), row({ hp: 12 }, { turf: 1 })]));
  assert.equal(sent.actorSnapshot.base, 0);
  pass(frame(8, [row({}), row({ hp: 12 }, { turf: 1 })]));
  assert(Array.isArray(sent.actors[0].body));
  assert.deepEqual(sent.actors[0].body[0], {});
});

test('a missing reply, old epoch, replay, unknown key or orphan partial fails before presentation', () => {
  const send = createActorFrameEncoder(21), receive = createActorFrameDecoder(21);
  const first = frame(1, [row({ hp: 100 })]);
  const second = frame(2, [row({ hp: 90 })]);
  const third = frame(3, [row({ hp: 80 })]);
  [first, second, third].forEach(send);
  assert.throws(() => receive(structuredClone(second)), /epoch\/sequence/);
  receive(structuredClone(first));
  assert.throws(() => receive(structuredClone(first)), /epoch\/sequence/);
  assert.throws(() => receive(structuredClone(third)), /epoch\/sequence/);
  const malformed = structuredClone(second);
  malformed.actors[0].body.stale = 1;
  assert.throws(() => receive(malformed), /changed shape/);
  assert.throws(() => receive({ ...structuredClone(second), actorSnapshot: { epoch: 20, base: 1 } }), /epoch\/sequence/);
  receive(structuredClone(second));
  receive(structuredClone(third));
  // A fresh match is a new epoch with a complete baseline; no old storage or
  // actors can bleed into it, even if the old reply's id is also one.
  const next = createActorFrameDecoder(22);
  assert.throws(() => next(structuredClone(first)), /epoch\/sequence/);
  assert.throws(() => next({
    ...structuredClone(first), actors: [{ ...row({ hp: 2 }), body: null }],
    actorSnapshot: { epoch: 22, base: 0 },
  }), /lost baseline/);
  const fresh = frame(1, [row({ hp: 20 }), row({ hp: 100 })]);
  createActorFrameEncoder(22)(fresh);
  next(structuredClone(fresh));
});
