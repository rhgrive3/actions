import test from 'node:test';
import assert from 'node:assert/strict';
import { botApplyTurfPaintMechanics } from '../runtime/bot-turf-paint.mjs';

function paint(kind, runner, { need = true, step = 0, hz = 60 } = {}) {
  const brain = {
    _turfPaintNeedPaint: need, _turfPaintPitchReady: true,
    _chargerStepT: step, paintPause: 0.02,
  };
  const actor = {
    id: 8, alive: true, grounded: true, groundTeam: 1,
    weapon: { id: 's3-charger-' + kind, family: 'charger', catalogRecord: { family: 'charger' } },
    weaponRunner: runner,
    intent: { squid: false, fire: false },
  };
  const move = { x: 0, z: 1, set(x, y, z) { this.x = x; this.z = z; return this; } };
  botApplyTurfPaintMechanics(brain, {}, actor, 1 / hz, move, true, 0, 0.8);
  return { fire: actor.intent.fire, squid: actor.intent.squid, hold: brain._turfHoldKid };
}

test('Squiffer: a native paint pause must not turn a full paint release into Charge Keep', () => {
  // A false hold with fire=false lets the turf adapter dive on a long own-ink path.
  for (const hz of [30, 60, 120]) {
    assert.deepEqual(paint('quick', { charging: true, charge: 1 }, { hz }),
      { fire: false, squid: false, hold: true });
  }
});

test('Squiffer: no release hold leaks into transit, sidestep, cooldown or another charger', () => {
  assert.equal(paint('quick', { charging: true, charge: 1 }, { need: false }).hold, false);
  assert.equal(paint('quick', { cooldown: 0.10 }).squid, true);
  assert.equal(paint('quick', { cooldown: 0.10 }, { step: 0.06 }).squid, true);
  assert.equal(paint('keeper', { charging: true, charge: 1 }, { need: false }).hold, false);
  assert.equal(paint('light', { cooldown: 0.10 }).squid, false);
});
