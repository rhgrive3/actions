import test from 'node:test';
import assert from 'node:assert/strict';
import { FixedClock } from '../../splatoon3/runtime/clock.mjs';
import { installUndrawnTickPresentation, undrawnTick } from '../undrawn-tick-presentation.mjs';

function harness() {
  class Projectiles {
    constructor() { this.draws = []; this.places = []; this.state = 0; }
    update(dt) { this.state += dt; this._placeSight('a', 's'); this._draw(); }
    _draw() { this.draws.push(this.state); return 'drawn'; }
    _placeSight(a, s) { this.places.push(this.state); return 'placed'; }
  }
  const G = { game: { s3Clock: new FixedClock() } };
  assert.equal(installUndrawnTickPresentation({ Projectiles }, G), true);
  assert.equal(installUndrawnTickPresentation({ Projectiles }, G), false, 'installs once');
  return { Projectiles, G };
}

test('projectile instance buffers and sight placement run only on the drawn tick, from the current state', () => {
  const { Projectiles, G } = harness();
  const p = new Projectiles(), clock = G.game.s3Clock;
  for (let i = 0; i < 10; i++) clock.advance(1 / 20, (dt) => p.update(dt));
  assert.equal(p.draws.length, 10, 'one draw per drawn frame');
  assert.equal(p.places.length, 10);
  for (let i = 0; i < 10; i++) assert.ok(Math.abs(p.draws[i] - (i + 1) * 3 / 60) < 1e-9, 'drawn from the state after every tick');
  assert.equal(p._utpSkipped, 20);
  p.draws.length = 0;
  for (let i = 0; i < 10; i++) clock.advance(1 / 60, (dt) => p.update(dt));
  assert.equal(p.draws.length, 10, '60 fps: every tick is drawn');
});

test('an undrawn debt slice skips presentation; outside the clock every call runs', () => {
  const { Projectiles, G } = harness();
  const p = new Projectiles(), clock = G.game.s3Clock;
  G.game._iwDebtUndrawnSlice = true;
  clock.advance(1 / 60, (dt) => p.update(dt));
  assert.equal(p.draws.length, 0);
  G.game._iwDebtUndrawnSlice = false;
  clock.advance(1 / 60, (dt) => p.update(dt));
  assert.equal(p.draws.length, 1);
  // menus, the practice showcase, clear() and tests call outside the clock
  assert.equal(p._draw(), 'drawn'); assert.equal(p._placeSight('a', 's'), 'placed');
  assert.equal(undrawnTick({}), false);
  assert.equal(undrawnTick({ game: { s3Clock: { advancing: true, finalTick: true } } }), false);
  assert.equal(undrawnTick({ game: { s3Clock: { advancing: true, finalTick: false } } }), true);
});
