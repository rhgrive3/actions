import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const loadout = [
  { main: 'runSpeed', subs: ['runSpeed'] },
  { main: 'ninjaSquid' },
  { main: 'stealthJump' },
];
const configured = {
  allies: ['roller'], enemies: [null, 'charger'],
  mutators: { ink: .5, damage: 2, speed: 1.25, special: 2 },
};

async function realm({ windowStorage = false, wire = null, settings = configured } = {}) {
  const f = await fixture({
    productionComposition: true,
    realProjectiles: true,
    adaptRuntime: adaptBuildSource,
    extraExports: `
      export { Match } from './inkwave-public/src/game/match.js';
      export { installCustomMatch, workerCustomRules } from './patches/splatoon3/runtime/custom-match.mjs';
      export { installCustomMatch as installDedicatedCustomMatch, workerCustomRules as dedicatedWorkerRules } from './patches/splatoon3/runtime/custom-match-install.mjs';
      export { replay, withRandom } from './patches/splatoon3/runtime/match-bridge.mjs';`,
  });
  const { G, Match, Projectiles, THREE } = f;
  G.scene = { add() {}, remove() {} };
  G.physics.groundProbe = (_x, _y, _z, _up, _down, _foot, hit) => Object.assign(hit, { hit: false });
  // Use the composed upstream Match→Actor.reset, not a second test implementation.
  G.level.spawnPads = [new THREE.Vector3(-12, 0, 0), new THREE.Vector3(12, 0, 0)];
  if (windowStorage) f.context.localStorage = {
    getItem(key) {
      if (key === 'inkwave.splatoon3.gear.v1') return JSON.stringify(loadout);
      if (key === 'inkwave.customMatch.v1') return JSON.stringify(settings);
      return null;
    },
  };
  assert.equal(f.installCustomMatch, f.installDedicatedCustomMatch, 'page re-export and Worker import share the same installer in this realm');
  assert.equal(f.workerCustomRules, f.dedicatedWorkerRules, 'page and Worker spellings address the same per-match WeakMap');
  const install = windowStorage ? f.installCustomMatch : f.installDedicatedCustomMatch;
  install(f, windowStorage ? undefined : m => m === G.match ? wire?.rules : undefined);
  const SampleCharacter = f.make().character.constructor;
  const m = (G.match = new Match({ mode: 'turf', weapon: 'shooter', duration: 180, difficulty: 'normal',
    CharacterClass: SampleCharacter, autopilot: true, style: { hair: 0, skin: 0 } }));
  if (wire) f.bindWorkerLoadout(m, wire.loadout);
  const draws = [];
  if (wire) f.replay(wire.draws, () => m.setup());
  else f.withRandom(() => {
    const value = ((draws.length * 811 + 456) % 2539) / 2539;
    draws.push(value);
    return value;
  }, () => m.setup());
  return { f, m, draws };
}
const facts = ({m}) => Array.from(m.actors, a => [
  a.weaponId, a.s3.abilityPoints.runSpeed || 0, a.s3.modifiers.runSpeed,
  a.s3.modifiers.ninjaSquid, a.s3.modifiers.stealthJump, a.weapon.inkPerShot, a.weapon.specialCost,
]);
const send = ({ f, m, draws }) => structuredClone({
  loadout: m.local.s3.loadout, rules: f.workerCustomRules(m), draws,
});

test('page and storage-less Worker agree on equipped AP, configured Bot slots and custom rules', async () => {
  const page = await realm({ windowStorage: true });
  const wire = send(page);
  const worker = await realm({ wire });
  assert.equal(worker.f.context.localStorage, undefined);
  const rows = facts(worker);
  assert.deepEqual(rows, facts(page));
  assert.equal(rows[0][0], 'shooter');
  assert.equal(rows[0][1], 13);
  assert.equal(rows[0][3], true);
  assert.equal(rows[0][4], true);
  assert.equal(rows[1][0], 'roller');
  assert.equal(rows[5][0], 'charger');
  assert.equal(rows[1][1], 0, 'unconfigured Bot gear does not inherit the player loadout');
  assert.equal(worker.f.G.projectiles.applyHit.s3Mutator, 2);
  // Actor-driven refresh must not consult Worker storage or lose its gear.
  const player = worker.m.local;
  player.setWeapon(player.weaponId);
  assert.equal(player.s3.abilityPoints.runSpeed, 13);
  assert.equal(player.s3.modifiers.ninjaSquid, true);
  assert.equal(player.s3.modifiers.stealthJump, true);
});

test('neutral match with no stored profile matches the corresponding zero-AP baseline', async () => {
  const page = await realm();
  const worker = await realm({ wire: send(page) });
  assert.deepEqual(facts(worker), facts(page));
  assert(facts(worker).every(row => !row[1] && !row[3] && !row[4]));
  assert.equal(worker.f.G.projectiles.applyHit.s3Mutator, undefined);
});

test('setup normalization ignores out-of-range multipliers and unknown Bot weapons', async () => {
  const page = await realm();
  const wire = send(page);
  wire.rules = { allies: ['not-a-weapon'], mutators: { ink: 900, damage: Infinity, speed: -1, special: 17 } };
  wire.loadout = Array.from({length: 3}, () => ({main:'not-an-ability'}));
  const worker = await realm({ wire });
  assert.deepEqual(facts(worker), facts(page));
  assert.equal(worker.f.G.projectiles.applyHit.s3Mutator, undefined);
});
