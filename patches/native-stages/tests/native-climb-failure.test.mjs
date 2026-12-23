import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeFixture } from './fixture.mjs';

test('a bot slipping off a painted lip gives the wall up and the next route avoids it, at 30, 60 and 120 Hz', async () => {
  const f = await nativeFixture(), V = f.THREE.Vector3;
  for (const hz of [30, 60, 120]) {
    const climb = { lower: [0, 0, 0], upper: [1, 3, 0], normal: [-1, 0, 0], spine: [.3, 0, 0], paintStance: [-1, 0, 0], samples: [{ point: [.6, 1, 0], face: 0, u: 0, v: 0 }] };
    const edge = { to: 1, type: 'climb', cost: 10, climb }, nodes = [{ id: 0, x: 0, y: 0, z: 0, nb: [edge] }, { id: 1, x: 1, y: 3, z: 0, nb: [] }];
    const G = { nav: { nodes }, level: { native: true, manifest: { sourceNavigation: { wallClimb: true } }, faces: [] }, paint: { sample: () => 1 }, physics: { raycast: () => ({ hit: false }) } };
    const a = { pos: new V(.3, 2.4, 0), alive: true, team: 0, ink: 1, intent: { move: new V() } }, brain = { a, path: [0, 1], pi: 1 };
    let seconds = 0;
    while (brain.path && seconds < 20) { a.pos.y = 2.4 + .1 * Math.sin(seconds * 6); f.updateNativeClimb(brain, G, 1 / hz); seconds += 1 / hz; }
    assert.ok(seconds > 2.9 && seconds < 3.5, `${hz} Hz gives up after ${seconds.toFixed(2)} s`);
    assert.equal(edge.cost, 40);
    for (let n = 0; n < 5; n++) { brain.path = [0, 1]; brain.pi = 1; for (let i = 0; i < hz * 5 && brain.path; i++) f.updateNativeClimb(brain, G, 1 / hz); }
    assert.equal(edge.cost, 100, 'the penalty is bounded: an only way up stays usable');
  }
});
