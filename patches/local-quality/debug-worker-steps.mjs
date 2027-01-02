// Runs only in the authoritative match Worker on an explicit ⑦ capture.
// Keep wrappers installed across consecutive detailed batches. Clock callbacks
// are bracketed individually so one long tick cannot hide in a 12-tick mean.
import { createScopes, wrapSimulation } from './debug-scopes.mjs';

function instrument(G, now) {
  const actors = G.match.actors, of = key => actors.map(a => a[key]).filter(Boolean);
  const slots = new WeakMap();
  actors.forEach((a, i) => {
    for (const owner of [a, a.bot, a.character, a.weaponRunner])
      if (owner && typeof owner === 'object') slots.set(owner, i);
  });
  let bySlot, callers;
  const traceParents = new Set(['ray', 'ray.los', 'collide.ground', 'level.ground', 'paint.splat',
    'paint.region', 'nav.path', 'shots.step', 'mesh.ray', 'mesh.sweepSphere']);
  const scopes = createScopes(now, (label, self, total, parent) => {
    if (bySlot && traceParents.has(label)) {
      const pair = (parent || 'tick') + ' > ' + label;
      const edge = callers[pair] ||= [0, 0];
      edge[0] += total;
      edge[1]++;
    }
    const col = label === 'bot' ? 0 : label === 'actor' ? 1 : label === 'weapon' ? 2 : label === 'pose' ? 3 : -1;
    if (col < 0 || !bySlot) return;
    const i = slots.get(self);
    if (i !== undefined) bySlot[4 * i + col] += total;
  });
  wrapSimulation(scopes, G);
  // Do not hook queryBox, whose identity enables the Uint32 traversal.
  for (const [owners, group, names] of [
    [G.match, 'match', 'update updateController'],
    [G.match.controller, 'control', 'update computeAim _assistTarget'],
    [of('bot'), 'bot', '_tail _pickRetreat _pickRefill _trackedTarget _dryLine _fatLos _bossTick _bossPerceive _bossGoal _bossEvade'],
    [G.nav, 'nav', '_pathUncached'],
    [actors, 'actor', '_horizontal _integrate _updateSuperJump _finishFrame _events damage splat'],
    [of('weaponRunner'), 'weapon', '_auto _charger _roller _dualies _slosher _splatling'],
    [of('character'), 'pose', '_updateFeet _buildPose _applyPose _solveLimb _updateHair _updateSquid _applyFace _updateStates _poseWeapon _animWeapon'],
    [of('character').map(ch => ch.sourceMotion), 'motion', 'advance mixUpper applyForm applyBody alignWeapon applyAccessories updateSquid'],
    [of('character').map(ch => ch.sourceMotion?.bank), 'motion', 'sample'],
    [G.projectiles, 'shots', '_aimFrom _fireRound fireSlosh fireFlick fireCharger _blastBurst _explodeBomb applyHit _updateChargerDrops'],
    [G.projectiles?.inkFlight, 'flight', 'stepHead emitAlong updateDrops impact paint'],
    [G.paint, 'paint', '_cpuSplat _advanceSplatOwnership _finishSplatOwnership _emitGrowth _drawQuads sampleWorld'],
    [G.physics, 'collide', '_nativeContacts bodyFits reconcileSourceFootBody'],
    [G.level?.triangleWorld, 'mesh', 'ray rayDownBatch sweepSphere resolveCapsule capsuleContacts ground'],
  ]) {
    for (const name of names.split(' ')) scopes.wrap(owners, name, group + '.' + name.replace(/^_/, ''));
  }
  return {
    scopes,
    capture(edges) { callers = edges; },
    start() { bySlot = Array(actors.length * 4).fill(0); },
    end() { const row = bySlot; bySlot = null; return row; },
  };
}

export function createWorkerSteps(G, deep, now = () => performance.now(), readAtlas = () => 0) {
  const hooks = deep ? instrument(G, now) : null;
  const clock = G.game.s3Clock, original = clock.advance, own = Object.hasOwn(clock, 'advance');
  let batch, previous, last;
  function advance(elapsed, tick, budget, canAdvance) {
    return original.call(this, elapsed, step => {
      if (hooks) {
        hooks.scopes.take(); // separate sample-only/input work outside fixed ticks
        hooks.start();
      }
      const before = readAtlas();
      const start = now();
      const value = tick(step);
      const ms = now() - start;
      const row = { tick: this.ticks + 1, ms, final: this.finalTick, undrawn: !!G.game._iwDebtUndrawnSlice,
        atlasBytes: readAtlas() - before, shots: G.projectiles.list.length, bombs: G.projectiles.bombs.length, growth: G.paint.growing.length };
      if (hooks) {
        row.scopes = hooks.scopes.take();
        row.slots = hooks.end();
      }
      batch.ticks.push(row);
      return value;
    }, budget, canAdvance);
  }
  clock.advance = advance;
  return {
    deep,
    begin() {
      batch = { deep, ticks: [], pack: {}, previous };
      if (hooks) {
        batch.missing = hooks.scopes.missing;
        batch.callers = {};
        hooks.capture(batch.callers);
      }
      return batch;
    },
    packing(at) { last = at; },
    mark(name) { const at = now(); batch.pack[name] = at - last; last = at; },
    posted(id, ms) { previous = { id, ms }; },
    restore() {
      hooks?.scopes.restore();
      if (clock.advance !== advance) return;
      if (own) clock.advance = original;
      else delete clock.advance;
    },
  };
}
