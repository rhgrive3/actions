import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerCombat } from '../runtime/bot-ai-charger.mjs';

// m1-r5 (review F1, m2): the R-PEN discharge latch _pencilCombatDischarged
// must not survive death/respawn. resetChargerLifeState already resets its
// siblings (_pencilCombatHoldT / _pencilCombatPaintPoint); the latch was
// missing, so a discharge latched before death stayed set after respawn and
// suppressed the falling-edge hold for the next loaded round.
test('m1-r5 F1: pencil discharge latch is cleared on death reset', () => {
  const brain = {
    _pencilCombatDischarged: true,
    _pencilCombatHoldT: 0.4,
    _pencilCombatPaintPoint: { x: 1, z: 2 },
  };
  const actor = { alive: false, intent: { fire: true }, weaponRunner: { cooldown: 0 } };
  const res = applyChargerCombat(brain, {}, actor, 1 / 60, null, {});
  assert.equal(res, null, 'dead actor must not produce combat intent');
  assert.equal(brain._pencilCombatDischarged, false, 'discharge latch must clear on death reset');
  assert.equal(brain._pencilCombatHoldT, 0);
  assert.equal(brain._pencilCombatPaintPoint, null);
});
