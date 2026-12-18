import assert from 'node:assert/strict';
import { makeBotSpecialFixture, STEP } from './bot-special-fixture.mjs';
import { CANONICAL_KITS } from '../runtime/canonical-kits-data.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';

// Deterministic full BotBrain → Actor → paint chain. The wall starts at z=29.
export async function laneFixture() {
  const f = await makeBotSpecialFixture();
  const { G, THREE } = f;
  return function run(id, { z = 0, distance, frames = 72, prepare, fight = false, ink = 70, dt = STEP, onStep }) {
    G.time = 0;
    G.actors.length = 0;
    G.projectiles.clear();
    f.rounds.length = 0;
    G.paint = new G.paint.constructor(null, G.level, { atlasSize: 1024, maxDensity: 12, cell: .5 });
    if (prepare) {
      prepare((x, z, radius, team) => G.paint.splat(new THREE.Vector3(x, 0, z), radius, team, { seed: .5 }));
      for (let i = 0; i < 20; i++) G.paint.advanceSimulation(STEP);
    }
    const initial = G.paint.counts[0];
    const a = f.make(CANONICAL_KITS[id].special, 0, [0, 0, z], id);
    a._probeGround();
    a.special = 0;
    a.ink = ink;
    a.id = 0;
    const enemy = fight ? f.make('trizooka', 1, [0, 0, z + distance]) : null;
    if (enemy) enemy.special = 0;
    const brain = f.brain(a, enemy);
    assert.ok(brain._pathTo(new THREE.Vector3(0, 0, z + distance), .6), 'lane must have a legal route');
    brain.repath = 100;
    let jumps = 0, submerged = 0;
    const ground = a.groundTeam;
    for (let i = 0; i < frames; i++) {
      G.time = i * dt;
      brain.update(dt);
      stabilizeBotForm(a, dt, !!brain._nativeTraversalHandled, G);
      a.update(dt);
      G.projectiles.update(dt);
      G.paint.advanceSimulation(dt);
      onStep?.(i, a, brain);
      if (a.intent.jump) jumps++;
      if (a.submerged) submerged++;
    }
    return { jumps, submerged, ground, shots: f.rounds.length, cells: G.paint.counts[0] - initial, ink: a.ink, z: a.pos.z };
  };
}
