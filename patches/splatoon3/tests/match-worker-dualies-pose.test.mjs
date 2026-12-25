import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from './source-fixture.mjs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';
import { ALTERNATE_WEAPON_KITS } from '../runtime/alternate-weapon-kits-data.mjs';

const dt = 1 / 60;
const source = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url), 'utf8');
const start = source.indexOf('  m.actors.forEach(({ character: ch }, index) => {');
assert(start >= 0);
const hook = source.slice(start, source.indexOf('  m.start();', start));
const frame = source.slice(source.indexOf('function actorFields('))
  .replace('export function listen()', 'function listen()') + '\nlisten();';
const exports = `
  export { CHARACTER_FOOT_MODES, CHARACTER_FOOT_METRICS } from './inkwave-public/src/game/character.js';
  export { installWalkMotion } from './patches/splatoon3/runtime/walk.mjs';
  export { installWeaponMotion } from './patches/splatoon3/runtime/weapon-motion.mjs';
  export { installDualiesMotion, dualiesMotionSnapshot } from './patches/splatoon3/runtime/dualies-motion.mjs';
  export { fields, dirtyCells, trackShots, wallDropView } from './patches/splatoon3/runtime/match-bridge.mjs';
  export { present } from './patches/splatoon3/runtime/match-view.mjs';
`;

async function stage() {
  const f = await fixture({ productionComposition: true, includeCharacter: true, realProjectiles: true,
    adaptRuntime: adaptBuildSource, vmMathRandom: () => .4, extraExports: exports });
  const { G, THREE } = f;
  f.installWalkMotion(f, f.profile);
  f.installWeaponMotion(f, f.profile);
  f.installDualiesMotion(f, f.profile);
  G.scene = new THREE.Scene();
  G.settings = { quality: 'high' };
  G.actors = [];
  G.level = new f.Level({ bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    single: [{ kind: 'box', min: [-19, -1, -19], max: [19, 0, 19] }], half: [],
    spawnPads: [[-10, 0, -15], [10, 0, 15]], spawnBarrier: 0 });
  G.physics = new f.Physics(G.level);
  const a = new f.Actor({ team: 0, name: 'dualies-wire-fixture', weapon: 'dualies',
    CharacterClass: f.Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  const ch = a.character;
  ch.actor = a; ch.onEvent = null;
  G.scene.add(ch.root); G.actors.push(a);
  a.grounded = a.ground.hit = true;
  a.isLocal = true; a.slot = 0; a.form = 'kid';
  G.rig = { yaw: 0, pitch: 0 }; G.input = {};
  G.game = { s3Clock: new f.FixedClock() };
  Object.assign(G.match, { mode: 'turf', state: 'playing', local: a, actors: G.actors, time: 120, stateT: 60 });
  G.game.match = G.match;
  Object.assign(G.paint, { _workerDirty: new Set(), grid: new Uint8Array(1), counts: [0, 0], version: 0, clock: 0, useFixedPaintClock() {} });
  G.projectiles._draw = () => {};
  G.projectiles._syncChargingSights = () => {};
  // An already live player, not a newly spawning root that rejects actions.
  ch.tr.fill(9);
  a._finishFrame(dt);
  return { f, G, a, ch };
}

// A genuine Actor/Character produces each pose event; only rendering, outer
// scheduling and audio are omitted. The production reply transfers the actual
// event list to the separately-instantiated Character through MessageChannel.
function wire({ f, G }, t, packDualiesPose) {
  const events = [], { port1, port2 } = new MessageChannel();
  t.after(() => { port1.close(); port2.close(); });
  const receive = () => receiveMessageOnPort(port2)?.message;
  const self = { postMessage: (...args) => port1.postMessage(...args) };
  const { fields, dirtyCells, trackShots, wallDropView } = f;
  vm.runInNewContext(hook, { G, m: G.match, d: { slots: [0] }, game: G.game, verify: false, fields, events, packDualiesPose });
  vm.runInNewContext(frame, { G, events, wakes: new Map(), deadline: null, verify: false,
    step() {}, beginAtlas() {}, finishAtlas: () => new Float64Array(), resetAtlas() {},
    self, fields, dirtyCells, shotId: trackShots(G.projectiles), wallDropView, performance });
  assert.equal(receive()?.type, 'boot');
  let id = 0;
  return async (count) => {
    await self.onmessage({ data: { type: 'step', id: ++id, count } });
    const packet = receive();
    assert.equal(packet?.type, 'frame', packet?.message);
    return packet;
  };
}

test('native Worker Dualies replay the real startup, tumble and retirement, including batched poses', async t => {
  let packDualiesPose;
  // Same test against the old source must fail on the missing visual phase,
  // not on an import of a helper that did not yet exist there.
  if (hook.includes('packDualiesPose('))
    ({ packDualiesPose } = await import('../runtime/match-dualies-pose.mjs'));
  const owner = await stage(), view = await stage(), send = wire(owner, t, packDualiesPose);
  const { a, G } = owner;
  const check = async (n, mutate) => {
    const ownerPose = owner.f.dualiesMotionSnapshot(owner.ch);
    const packet = await send(n);
    mutate?.(packet.events);
    view.f.present(view.G, view.G.match, packet, false);
    const seen = view.f.dualiesMotionSnapshot(view.ch);
    assert.equal(seen.phase, ownerPose.phase);
    assert.equal(seen.tumble, ownerPose.tumble);
    if (seen.phase) {
      assert.equal(seen.progress, ownerPose.progress);
      assert.ok(Math.hypot(...seen.direction.map((x, i) => x - ownerPose.direction[i])) < 1e-8);
    }
    assert.deepEqual(Array.from(view.a.pos.toArray()), Array.from(a.pos.toArray()));
    assert.equal(view.a.ink, a.ink);
    assert.equal(view.a.weaponRunner.dodge, null, 'the real mirror runner is never given a physics action');
    assert.equal(view.ch._workerDualiesPose, undefined, 'temporary renderer view is restored after posing');
    assert.equal(Object.hasOwn(packet.actors[0].runner.dodge ?? {}, 't'), false);
    return seen;
  };
  let tick = 0;
  const advance = (count, fire = false) => {
    for (let i = 0; i < count; i++) { G.time += dt; a.intent.fire = fire; a.update(dt); tick++; }
  };

  advance(1);
  assert.equal((await check(1)).phase, null);
  a.intent.fire = true;
  assert(a.weaponRunner.tryDodge(new owner.f.THREE.Vector3(1, 0, 1)));
  advance(2, true);
  assert.equal((await check(2)).phase, 'startup');
  advance(5, true);
  assert.equal((await check(5)).phase, 'roll');
  const previous = a.pos.x;
  advance(7, true);
  const mid = await check(7);
  assert.equal(mid.phase, 'roll'); assert(mid.tumble > 0);
  assert(a.pos.x > previous, 'the normal actor solver moved on the real flat floor');
  advance(3, true);
  assert.equal((await check(3)).phase, 'plant');
  a.weaponRunner.reset();
  advance(2);
  assert.equal((await check(2)).phase, null);
  assert.equal(tick, 20);

  a.intent.fire = true;
  assert(a.weaponRunner.tryDodge(new owner.f.THREE.Vector3(-1, 0, 0)));
  advance(2, true);
  const bad = await send(2);
  for (const [kind, row] of bad.events) {
    if (kind === 'pose') row.dualies = [0, -1, true];
  }
  view.f.present(view.G, view.G.match, bad, false);
  assert.equal(view.f.dualiesMotionSnapshot(view.ch).phase, null);
  assert.equal(view.ch._workerDualiesPose, undefined);
  advance(5, true);
  assert.equal((await check(5)).phase, 'roll', 'a valid subsequent pose restores normal playback');
});

test('all registered Dualies kits use their existing native or catalogue action, and missing/malformed view data cannot create one', async () => {
  if (!hook.includes('packDualiesPose(')) return; // independent guard/control, not the before/after reproduction
  const { packDualiesPose, unpackDualiesPose } = await import('../runtime/match-dualies-pose.mjs');
  const base = MAIN_WEAPON_CATALOG.records.filter(x => x.family === 'dualies');
  const byId = new Map(base.map(x => [x.id, x]));
  const variants = ALTERNATE_WEAPON_KITS.filter(x => byId.has(x.baseId));
  assert(base.length > 1 && variants.length > base.length);
  const cases = base.map(r => [r.id, r]).concat(variants.map(v => [v.id, byId.get(v.baseId)]));
  const character = {};
  for (const [id, record] of cases) {
    const direction = { x: .6, z: .8 }, action = { t: 1 / 60, dur: .2, startup: 0, startupDur: 2 / 60, direction };
    const runner = record.legacy ? { dodge: action, _dodgeDir: direction, lockT: 0 }
      : { dodge: null, catalogState: { roll: action, turret: 0 } };
    const actor = { weapon: record.legacy ? { id, kind: 'dualies' } : { id, catalogRecord: record }, weaponRunner: runner };
    const first = unpackDualiesPose(character, structuredClone(packDualiesPose(actor)));
    const original = first.dodge;
    assert.equal(original.t, action.t, id);
    assert.notStrictEqual(original, action, id);
    assert.deepEqual(first.direction, direction);
    action.t += 1 / 60;
    assert.strictEqual(unpackDualiesPose(character, structuredClone(packDualiesPose(actor))).dodge, original, id);
    if (record.legacy) runner.dodge = null;
    else { runner.catalogState.roll = null; runner.catalogState.turretHeld = true; }
    const after = unpackDualiesPose(character, structuredClone(packDualiesPose(actor)));
    assert.equal(after.dodge, null, id);
    assert.equal(after.planted, !record.legacy, id);
  }
  assert.equal(packDualiesPose({ weapon: { kind: 'shooter' } }), undefined);
  for (const missing of [undefined, null, [], [3, 0, false, .1, 0, 0, 0, 0, 1], [0, 0, 'yes']])
    assert.equal(unpackDualiesPose(character, missing), undefined);
});
