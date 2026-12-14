import assert from 'node:assert/strict';
import test from 'node:test';
import { makeBotSpecialFixture } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

// Real ranked BotBrain, Actor, paint, projectile and catalogue canopy update.
// Supply one distant uncontested goal, so no duel or teammate owns the input.
function traverse(f, variant, hz, contest) {
  const { G, THREE } = f;
  const id = 's3-shelter-' + variant;
  G.time = 0;
  G.actors.length = 0;
  G.projectiles.clear();
  f.rounds.length = 0;
  G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
  const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, 0], id);
  a._probeGround();
  a.special = 0;
  a.id = 0;
  const b = f.brain(a);
  const pos = [0, 0, 24];
  assert.ok(b._pathTo(new THREE.Vector3(...pos), .6));
  b.repath = 100;
  const row = { id: '0:0', team: 0, pos: [0, 0, 0], alive: true, grounded: true, remote: false };
  G.match.mode = 'zones';
  const ranked = G.match.ranked = {
    mode: 'zones', frame: { actors: [row], inputs: {} }, stage: {},
    rule: { state: {}, botGoal: () => ({ action: 'paint', pos }) },
  };
  const dt = 1 / hz, ticks = 1.5 * hz;
  let open = 0, shots = 0, previous = 0, swimming = 0;
  for (let i = 0; i < ticks; i++) {
    ranked.elapsed = G.time = i * dt;
    row.pos = a.pos.toArray();
    b.update(dt);
    stabilizeBotForm(a, dt, !!b._nativeTraversalHandled, G);
    a.update(dt);
    G.projectiles.update(dt);
    G.paint.advanceSimulation(dt);
    // Repaint behind each pass so the sustained-paint case sees multiple
    // real 26-frame cycles instead of immediately swimming through the lane.
    if (contest) G.paint.grid.fill(2);
    if (f.rounds.length > previous) shots++;
    previous = f.rounds.length;
    if (a.weaponRunner.catalogState?.canopy?.open) open++;
    if (a.submerged) swimming++;
  }
  return { open, shots, swimming, ticks };
}

test('Ranked: Undercover keeps its shield through repeated pending shots and releases to swim', async () => {
  const f = await makeBotSpecialFixture();
  for (const hz of [30, 60, 120]) {
    const line = traverse(f, 'compact', hz, true);
    assert.equal(line.shots, 4, 'continuous hold must not accelerate fire');
    assert.equal(line.open, line.ticks - Math.ceil(11 * hz / 60), 'shield stays open after initial startup');
    const clear = traverse(f, 'compact', hz, false);
    assert.ok(clear.swimming > hz / 2, 'a cleared route still allows the faster swim');
    assert.ok(clear.shots < line.shots);
  }
  for (const variant of ['normal', 'wide', 'focus']) {
    const tap = traverse(f, variant, 60, true);
    assert.ok(tap.shots >= 2, variant + ' retains repeated taps');
    assert.equal(tap.open, 0, variant + ' does not inherit the continuous hold');
  }
});
