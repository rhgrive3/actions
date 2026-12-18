import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adaptSource } from '../adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource } from '../../local-quality/adapter.mjs';
import { adaptNetworkSource } from '../../network-replication/adapter.mjs';
import { adaptRange } from '../../practice-range/adapter.mjs';
import { ARC_PREVIEW_MIN_INTERVAL_S } from '../runtime/weapons.mjs';

// The complete production installer and adapter run once in one VM. Duplicate
// installers are exercised separately and must retain the original registry.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = path.resolve(process.env.INKWAVE_UPSTREAM_SOURCE || path.join(ROOT, 'inkwave-public'));
const DETAIL_HOOKS = [
  ['jump', 'jumpMotionSnapshot'], ['landing', 'landingMotionSnapshot'], ['swim', 'swimMotionSnapshot'],
  ['wall', 'wallMotionSnapshot'], ['form', 'formMotionSnapshot'], ['dualies', 'dualiesMotionSnapshot'],
  ['roller-detail', 'rollerDetailMotionSnapshot'], ['superjump', 'superjumpMotionSnapshot'],
  ['squidroll', 'squidrollMotionSnapshot'], ['hit-spawn', 'hitSpawnMotionSnapshot'],
  ['idle', 'idleMotionSnapshot'], ['emotes', 'emotesMotionSnapshot'], ['special', 'specialMotionSnapshot'],
  ['face', 'faceMotionSnapshot'], ['weapon-detail', 'weaponDetailMotionSnapshot'], ['flow', 'flowMotionSnapshot'],
];
let cached;
async function production() {
  if (cached) return cached;
  const context = vm.createContext({ console, performance, URL, TextEncoder }), modules = new Map();
  const load = requested => {
    let file = requested.startsWith(path.join(SRC, 'patches') + path.sep)
      ? path.join(ROOT, path.relative(SRC, requested)) : requested;
    if (file.startsWith(path.join(ROOT, 'src') + path.sep)) file = path.join(SRC, path.relative(ROOT, file));
    if (modules.has(file)) return modules.get(file);
    const baseline = process.env.INKWAVE_ADMISSION_BASELINE_RUNTIME_DIR;
    const prior = baseline && file.startsWith(path.join(ROOT, 'patches/splatoon3/runtime') + path.sep)
      ? path.join(fs.realpathSync(baseline), path.basename(file)) : null;
    const raw = fs.readFileSync(prior && fs.existsSync(prior) ? prior : file, 'utf8');
    const relative = path.relative(SRC, file);
    let source = file.startsWith(SRC + path.sep) ? adaptRange(relative, adaptNetworkSource(relative, adaptQualitySource(relative, adaptReliability(relative, adaptTouchLayout(relative, adaptSource(relative, raw)))))) : raw;
    // Use only the real production adapter. A missing release/preview export
    // or connection must fail here instead of being repaired by the fixture.
    const module = new vm.SourceTextModule(source,
      { context, identifier: file, initializeImportMeta(meta) { meta.url = pathToFileURL(file).href; } });
    modules.set(file, module); return module;
  };
  const entry = new vm.SourceTextModule(`
    export { install } from './patches/splatoon3/runtime/install.mjs';
    export { updateStormHold, isStormHolding } from './patches/splatoon3/runtime/storm-effects.mjs';
    export { FixedClock } from './patches/splatoon3/runtime/clock.mjs';
    export { Level } from './inkwave-public/src/world/level.js';
    export { CHARACTER_BOMB_POSE } from './inkwave-public/src/game/character.js';
    export { installBombMotion, bombMotionSnapshot, bombReleasePosition, bombPreviewPosition } from './patches/splatoon3/runtime/bomb-motion.mjs';
    ${DETAIL_HOOKS.map(([module, snapshot]) => `export { ${snapshot} } from './patches/splatoon3/runtime/${module}-motion.mjs';`).join('\n')}
  `, { context, identifier: path.join(ROOT, 'bomb-test-entry.mjs') });
  await entry.link((specifier, from) => load(specifier === 'three'
    ? path.join(SRC, 'vendor/three/build/three.module.js')
    : specifier.startsWith('three/addons/')
      ? path.join(SRC, 'vendor/three/jsm', specifier.slice('three/addons/'.length))
      : path.resolve(path.dirname(from.identifier), specifier)));
  await entry.evaluate();
  const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'patches/splatoon3/profile.json')));
  const api = { ...entry.namespace.install(profile), CHARACTER_BOMB_POSE: entry.namespace.CHARACTER_BOMB_POSE };
  for (const stamp of [
    'inkwave.s3.bomb-motion.install.v1', 'inkwave.splatoon3.jump-motion.v1', 'inkwave.splatoon3.landing-motion.v1',
    'inkwave.s3.swim-motion.install.v1', 'inkwave.s3.wall-motion.install.v1', 'inkwave.s3.form-motion.install.v1',
    'inkwave.splatoon3.dualies-motion.v1', 'inkwave.s3.roller-detail-motion.install.v1',
    'inkwave.s3.superjump-motion.installed.v1', 'inkwave.s3.squidroll-motion.install.v1',
    'inkwave.s3.hit-spawn-motion.install.v1', 'inkwave.s3.idle-motion.install.v1',
    'inkwave.splatoon3.emotes-motion.v1', 'inkwave.s3.special-motion.install.v1', 'inkwave.s3.face-motion.install.v1',
  ]) assert.ok(Object.hasOwn(api.Character.prototype, Symbol.for(stamp)), 'actual production installation missing ' + stamp);
  // Applying the same installer twice must not stack pose or reset wrappers.
  const wrapper = api.Character.prototype._buildPose;
  entry.namespace.installBombMotion(api, profile);
  assert.equal(api.Character.prototype._buildPose, wrapper);
  const { G, THREE } = api;
  G.teamColors = [new THREE.Color('#ff8a14'), new THREE.Color('#2f5bff')];
  G.scene = new THREE.Scene(); G.level = { blocks: [], groundHeight: () => 0,
    queryBlocks: (_a, _b, _c, _d, out) => { out.length = 0; return out; } };
  G.paint = { sample: () => 1, splat: () => 0 }; G.match = { playing: () => true };
  G.physics = new api.Physics(G.level);
  G.actors = []; G.time = 0;
  cached = { ...api, ...entry.namespace, profile }; return cached;
}
function rig(api, kind = 'shooter', enabled = true) {
  const { G, THREE, Actor, Character } = api;
  const a = new Actor({ team: 0, name: 'bomb motion regression', weapon: kind,
    CharacterClass: Character, style: { hair: 0, skin: 2, outfit: 0, eyes: 0 } });
  a.isLocal = true; a.grounded = true; a.ground.hit = true;
  // These base kits now carry deployed catalogue subs. This fixture tests
  // native held-bomb animation across main rigs, so explicitly select a bomb.
  if (['blaster', 'slosher', 'splatling'].includes(kind)) {
    a.weapon = { ...a.weapon, sub: 'suction' }; a.weaponRunner.reset();
  }
  const ch = a.character; ch.actor = a; ch.onEvent = null; ch.s3BombMotionEnabled = enabled;
  G.actors = [a]; G.scene.add(ch.root);
  const projectiles = new api.Projectiles(G.scene);
  const releaseEvents = [];
  const throwBomb = projectiles.throwBomb;
  projectiles.throwBomb = function (owner) {
    releaseEvents.push({ held: ch.bombHeld, visible: ch.bomb.group.visible,
      timer: ch.tr[api.CHARACTER_TIMERS.T_THROW], ink: a.ink });
    const result = throwBomb.call(this, owner);
    releaseEvents[releaseEvents.length - 1].position = this.bombs[this.bombs.length - 1].pos.toArray();
    return result;
  };
  // Keep native bomb creation/geometry/velocity; projectile hits and other
  // weapon volleys are separate tests. This fixture needs no renderer.
  for (const name of ['fireShooter', 'fireDualies', 'fireCharger', 'fireSplatling', 'fireBlaster', 'fireSlosh', 'fireFlick'])
    projectiles[name] = () => {};
  function step(dt = 1 / 60, input = {}) {
    G.projectiles = projectiles;
    a.intent.fire = !!input.fire; a.intent.sub = !!input.sub;
    // This rig calls the runner directly; Actor.update owns the Slosher 16F post-shot countdown (#926).
    const runner = a.weaponRunner; if (runner.s3SloshPostShot > 0) runner.s3SloshPostShot = Math.max(0, runner.s3SloshPostShot - dt);
    G.time += dt; a.lastFire += dt; a.weaponRunner.update(dt, input); a._finishFrame(dt); ch.root.updateMatrixWorld(true);
    assert.ok(Array.from(ch.P).every(Number.isFinite));
    assert.ok(ch.getMuzzle(new THREE.Vector3()).toArray().every(Number.isFinite));
  }
  function grip(side) {
    const weapon = side === 'L' ? ch.weapon.left : ch.weapon;
    const bone = side === 'L' ? ch.bones.handL : ch.bones.handR;
    const point = side === 'L' ? weapon.def.handL : weapon.def.handR;
    return weapon.off.localToWorld(point.pos.clone()).distanceTo(bone.getWorldPosition(new THREE.Vector3()));
  }
  for (let i = 0; i < 90; i++) step();
  return { a, ch, step, grip, projectiles, releaseEvents,
    close() { for (const bomb of projectiles.bombs) G.scene.remove(bomb.mesh); G.scene.remove(projectiles.blobs); ch.dispose(); } };
}
function drawnVertices(group, THREE) {
  const result = [];
  group.traverse(mesh => {
    if (!mesh.isMesh || !mesh.visible) return;
    const geometry = mesh.geometry, position = geometry.getAttribute('position'), index = geometry.index;
    assert.ok(index, 'native held/projectile geometry is measured from its indexed draw');
    const start = geometry.drawRange.start, end = Math.min(index.count, start + geometry.drawRange.count);
    for (let i = start; i < end; i++)
      result.push(new THREE.Vector3().fromBufferAttribute(position, index.getX(i)).applyMatrix4(mesh.matrixWorld));
  });
  return result;
}
function fields(object) {
  const result = {};
  for (const key of Object.keys(object)) {
    const value = object[key], type = typeof value;
    if (value === null || ['number', 'string', 'boolean', 'undefined'].includes(type)) result[key] = value;
    else if (ArrayBuffer.isView(value)) result[key] = Array.from(value);
    else if (value?.isVector2 || value?.isVector3 || value?.isVector4 || value?.isQuaternion || value?.isEuler || value?.isMatrix3 || value?.isMatrix4 || value?.isColor)
      result[key] = Array.from(value.toArray());
  }
  return result;
}
function preservedRig(r, api, includePhysics = false) {
  const nodes = [];
  r.ch.root.traverse(node => nodes.push({ name: node.name, position: Array.from(node.position.toArray()),
    rotation: Array.from(node.rotation.toArray()), quaternion: Array.from(node.quaternion.toArray()), scale: Array.from(node.scale.toArray()),
    matrix: Array.from(node.matrix.elements), world: Array.from(node.matrixWorld.elements), visible: node.visible, dirty: node.matrixWorldNeedsUpdate }));
  return { character: fields(r.ch), feet: Array.from(r.ch.feet, fields), nodes,
    face: fields(r.ch.face), gaze: fields(r.ch.gz), blink: fields(r.ch.bl),
    motions: Object.fromEntries(DETAIL_HOOKS.map(([module, snapshot]) => [module, JSON.parse(JSON.stringify(api[snapshot](r.ch)))])),
    weapon: fields(r.ch.weapon), leftWeapon: r.ch.weapon.left ? fields(r.ch.weapon.left) : null,
    actor: fields(r.a), anim: fields(r.a.anim), intent: fields(r.a.intent), runner: fields(r.a.weaponRunner),
    flow: fields(r.a.s3.flow),
    ...(includePhysics ? { physics: fields(api.G.physics), physicsQuery: Array.from(api.G.physics._ids) } : {}),
    time: api.G.time, launches: r.projectiles.bombs.length };
}
function countCalls(ch) {
  const counts = {};
  for (const name of ['update', '_trackRoot', '_updateFeet', '_buildPose', '_animWeapon', '_applyFace', '_updateHair', '_hairKick', '_updateTank', '_applyJiggle', '_applyFingers', 'rng']) {
    const previous = ch[name]; counts[name] = 0;
    ch[name] = function (...args) { counts[name]++; return previous.apply(this, args); };
  }
  return counts;
}

test('admitted release creates its projectile in whip posture without a second cock after minimum ready time', async () => {
  const api = await production(), C = api.CHARACTER_CHANNELS, T = api.CHARACTER_TIMERS;
  const measurements = [];
  for (const hz of [30, 60, 120]) for (const holdFrames of [1, hz / 2]) {
    const old = rig(api, 'shooter', false), r = rig(api);
    try {
      for (const x of [old, r]) {
        for (let i = 0; i < holdFrames; i++) x.step(1 / hz, { sub: true });
        assert.equal(x.projectiles.bombs.length, 0);
        x.step(1 / hz, { subReleased: true });
        // A short tap is now queued by the native gameplay ready gate. The
        // pose assertions below concern actual emission, not physical R-up.
        for (let wait = 0; x.a.weaponRunner.s3SubReady?.pending && wait < Math.ceil(hz * 5 / 60) + 2; wait++) {
          assert.equal(x.projectiles.bombs.length, 0); x.step(1 / hz);
        }
        assert.equal(x.projectiles.bombs.length, 1);
        assert.equal(x.a.ink, 30, 'actual 70 ink cost remains on the release tick');
        assert.ok(Math.abs(x.ch.tr[T.T_THROW] - 1 / hz) < 1e-8, 'native Float32 clock advances by exactly one rendered update');
      }
      assert.equal(r.releaseEvents[0].timer, 0, 'native release clock is not delayed');
      assert.equal(r.releaseEvents[0].held, false);
      assert.equal(r.releaseEvents[0].visible, false, 'held mesh disappears before actual projectile creation');
      assert.ok(r.ch.P[C.CHEST + 1] < old.ch.P[C.CHEST + 1] - .1,
        'actual torso has already unwound at release; native counterfactual still turns backward');
      assert.ok(r.ch.P[C.FARML] > -1, 'release arm is extended in the first rendered release pose');
      assert.ok(r.ch.P[C.IKL] < .001, 'support hand is released from the main weapon');
      const bomb = r.projectiles.bombs[0];
      assert.deepEqual(Array.from(bomb.pos.toArray()), Array.from(api.bombMotionSnapshot(r.ch).releasePosition));
      assert.ok(bomb.pos.distanceTo(r.a.pos.clone().add(new api.THREE.Vector3(0, 1.35, 0))) > .5,
        'the fixed native origin is corrected to the physical release prop, with no rendered/collider split');
      assert.ok(bomb.mesh.position.distanceTo(bomb.pos) < 1e-12);
      assert.ok(bomb.vel.distanceTo(r.projectiles.throwVelocity(r.a, api.SUB.bomb.throwSpeed, new api.THREE.Vector3())) < 1e-12);
      assert.equal(bomb.fuse, old.projectiles.bombs[0].fuse); assert.equal(bomb.fuse, -1);
      assert.equal(bomb.age, 0, 'no gameplay bomb lifetime elapses during release sampling');
      bomb.mesh.updateMatrixWorld(true);
      const projectileVertices = drawnVertices(bomb.mesh, api.THREE);
      assert.ok(projectileVertices.length > 100);
      const hand = r.ch.bones.handL.getWorldPosition(new api.THREE.Vector3());
      measurements.push({ hz, holdFrames, oldChestYaw: old.ch.P[C.CHEST + 1], chestYaw: r.ch.P[C.CHEST + 1],
        oldElbowPitch: old.ch.P[C.FARML], elbowPitch: r.ch.P[C.FARML],
        releaseHand: hand.toArray(), launchOrigin: bomb.pos.toArray(), oldLaunchOrigin: old.projectiles.bombs[0].pos.toArray(),
        nativeFixedOriginCorrection: bomb.pos.distanceTo(old.projectiles.bombs[0].pos), muzzle: r.ch.getMuzzle(new api.THREE.Vector3()).toArray(),
        nearestDrawnProjectileVertexToHand: Math.min(...projectileVertices.map(v => v.distanceTo(hand))),
        nativeArmReachErrors: Array.from(r.ch.ikErr.slice(0, 2)) });
      assert.ok(Math.min(...projectileVertices.map(v => v.distanceTo(hand))) < .22,
        'the real hand is at the actually drawn projectile body on the release frame');
      for (let i = 0; i < hz; i++) r.step(1 / hz);
      assert.equal(api.bombMotionSnapshot(r.ch).throwing, false);
      assert.equal(r.ch.bomb.group.visible, false);
      assert.ok(r.ch.P[C.UARML] > -1, 'throw overlay is gone; native shooter carry arm resumes');
      assert.ok(r.grip('R') < .03); assert.ok(Array.from(r.ch.ikErr.slice(0, 2)).every(error => error < .001), 'native arm reach is feasible');
    } finally { old.close(); r.close(); }
  }
  if (process.env.INKWAVE_BOMB_EVIDENCE) {
    const destination = fs.realpathSync(process.env.INKWAVE_BOMB_EVIDENCE);
    assert.ok(destination.startsWith('/mnt/workspace/.dev-state/agent-work/evidence/'));
    const file = path.join(destination, 'release-geometry.json'), pending = file + '.pending';
    fs.writeFileSync(pending, JSON.stringify(measurements, null, 2) + '\n'); fs.renameSync(pending, file);
  }
});

test('actual Storm deployment keeps the special throw and never starts bomb recovery', async () => {
  const api = await production(), traces = [];
  const previous = { physics: api.G.physics, level: api.G.level };
  const level = { blocks: [], queryBlocks: (_a, _b, _c, _d, out) => { out.length = 0; return out; },
    groundHeight: () => 0, spawnPads: [new api.THREE.Vector3(-80,0,0),new api.THREE.Vector3(80,0,0)], spawnBarrier: 0 };
  api.G.level = level; api.G.physics = new api.Physics(level);
  try {
    for (const enabled of [false, true]) {
      const r = rig(api, 'shooter', enabled), rows = [];
      try {
        r.a.weapon = { ...r.a.weapon, special: 'storm' };
        api.G.projectiles = r.projectiles;
        r.a.special = r.a.specialCost(); r.a._startSpecial();
        assert.equal(api.isStormHolding(r.a), true); assert.equal(r.projectiles.bombs.length, 0);
        r.a.intent.sub = true; api.updateStormHold(r.a, 1 / 60, api.G);
        r.a.intent.sub = false;
        // Release is frame one of native Storm's 13-frame startup.
        for (let frame = 1; frame <= 12; frame++) {
          api.updateStormHold(r.a, 1 / 60, api.G);
          assert.equal(r.projectiles.bombs.length, 0, 'no canister before startup frame 13');
          assert.equal(api.isStormHolding(r.a), true);
          if (enabled) assert.equal(api.bombMotionSnapshot(r.ch).throwing, false, 'startup never begins bomb recovery');
        }
        api.updateStormHold(r.a, 1 / 60, api.G);
        assert.equal(r.projectiles.bombs.length, 1); assert.equal(r.projectiles.bombs[0].kind, 'storm');
        if (enabled) assert.equal(api.bombMotionSnapshot(r.ch).throwing, false, 'the native throw event also belongs to Storm');
        for (let i = 0; i < 40; i++) {
          if (r.a.specialActive) r.a._updateSpecial(1 / 60);
          r.a._finishFrame(1 / 60); r.ch.root.updateMatrixWorld(true);
          rows.push({ pose: Array.from(r.ch.P), hands: ['handL', 'handR'].map(n => r.ch.bones[n].getWorldPosition(new api.THREE.Vector3()).toArray()),
            ik: Array.from(r.ch.ikErr), clocks: Array.from(r.ch.tr), ink: r.a.ink, hp: r.a.hp, pos: r.a.pos.toArray(), vel: r.a.vel.toArray() });
        }
        assert.equal(rows.length, 40, 'real special deployment and post-deployment recovery were exercised'); traces.push(rows);
      } finally { r.projectiles.clear(); r.close(); }
    }
    assert.deepEqual(traces[1], traces[0], 'bomb ownership cannot bypass the installed special throw pose');
  } finally { api.G.physics = previous.physics; api.G.level = previous.level; }
});

test('actual indexed held bomb stays attached and dualies pistol makes room until recovery ends', async () => {
  const api = await production(), C = api.CHARACTER_CHANNELS;
  const r = rig(api, 'dualies');
  try {
    for (let i = 0; i < 40; i++) r.step(1 / 60, { sub: true });
    assert.equal(r.ch.bombHeld, true); assert.equal(r.ch.bomb.group.visible, true);
    assert.equal(r.ch.bomb.group.parent, r.ch.bones.handL);
    assert.equal(r.ch.weapon.left.pivot.visible, false);
    const hand = r.ch.bones.handL.getWorldPosition(new api.THREE.Vector3());
    const vertices = drawnVertices(r.ch.bomb.group, api.THREE);
    assert.ok(vertices.length > 50); assert.ok(Math.min(...vertices.map(v => v.distanceTo(hand))) < .12);
    assert.ok(Array.from(r.ch.ikErr.slice(0, 2)).every(error => error < .001)); assert.ok(r.grip('R') < .03);
    r.step(1 / 60, { subReleased: true });
    for (let i = 0; i < 29; i++) {
      assert.equal(r.ch.weapon.left.pivot.visible, false, 'pistol cannot float at its anchor while the left arm follows through');
      r.step();
    }
    for (let i = 0; i < 70; i++) r.step();
    assert.equal(r.ch.weapon.left.pivot.visible, true); assert.ok(r.ch.P[C.IKL] > .999);
    assert.ok(r.grip('L') < .03); assert.ok(Array.from(r.ch.ikErr.slice(0, 2)).every(error => error < .001), 'native arm reach is feasible again');
  } finally { r.close(); }
});

test('empty release and cancel remove held copy without manufacturing a throw', async () => {
  const api = await production();
  for (const input of [{ subReleased: true }, {}]) {
    const r = rig(api, 'dualies');
    try {
      for (let i = 0; i < 30; i++) r.step(1 / 60, { sub: true });
      r.a.ink = 0; r.step(1 / 60, input);
      assert.equal(r.projectiles.bombs.length, 0); assert.equal(r.ch.bombHeld, false);
      assert.equal(r.ch.bomb.group.visible, false); assert.equal(api.bombMotionSnapshot(r.ch).throwing, false);
      for (let i = 0; i < 60; i++) r.step();
      assert.ok(r.grip('L') < .03);
    } finally { r.close(); }
  }
});

test('hidden, form, death, reset, disposal and weapon swap invalidate owned bomb state', async () => {
  const api = await production(), T = api.CHARACTER_TIMERS;
  for (const action of ['hide', 'form', 'death', 'reset', 'swap', 'dispose']) {
    const r = rig(api, 'dualies');
    try {
      for (let i = 0; i < 20; i++) r.step(1 / 60, { sub: true });
      const beforeClock = r.ch.tr[T.T_THROW];
      if (action === 'hide') r.ch.setVisible(false);
      if (action === 'form') { r.a.form = 'squid'; r.step(1 / 60, { sub: true }); }
      if (action === 'death') r.a.splat(null, 'test');
      if (action === 'reset') r.a.reset();
      if (action === 'swap') r.a.setWeapon('slosher');
      if (action === 'dispose') r.ch.dispose();
      assert.equal(r.ch.bombHeld, false, action); assert.equal(r.ch.bomb.group.visible, false, action);
      assert.equal(r.ch.bombSwap, 0, action); assert.equal(r.ch.tr[T.T_THROW], ['reset', 'death', 'swap'].includes(action) ? 99 : action === 'form' ? Math.fround(beforeClock + 1 / 60) : beforeClock, action);
      assert.equal(api.bombMotionSnapshot(r.ch).throwing, false, action);
      if (action === 'hide' || action === 'form') {
        if (action === 'hide') r.ch.setVisible(true); else r.a.form = 'kid';
        for (let i = 0; i < 30; i++) r.step(1 / 60, { sub: true });
        assert.equal(r.ch.bombHeld, true, 'current actual input rebuilds fresh hold after return');
        r.step(1 / 60, { subReleased: true });
        r.step(1 / 60);
        assert.equal(r.projectiles.bombs.length, 1);
      }
    } finally { if (action !== 'dispose') r.close(); }
  }
  for (const action of ['reset', 'swap', 'form', 'hide', 'death']) {
    const r = rig(api);
    try {
      for (let ready = 0; ready < 6; ready++) r.step(1 / 60, { sub: true });
      r.step(1 / 60, { subReleased: true });r.step(1 / 60);
      assert.equal(api.bombMotionSnapshot(r.ch).throwing, true);
      const beforeClock = r.ch.tr[T.T_THROW];
      if (action === 'reset') r.a.weaponRunner.reset();
      if (action === 'swap') r.a.setWeapon('charger');
      if (action === 'form') { r.a.form = 'squid'; r.step(); }
      if (action === 'hide') r.ch.setVisible(false);
      if (action === 'death') r.a.splat(null, 'test');
      assert.equal(api.bombMotionSnapshot(r.ch).throwing, false, action);
      assert.equal(r.ch.tr[T.T_THROW], ['reset', 'death', 'swap'].includes(action) ? 99 : action === 'form' ? Math.fround(beforeClock + 1 / 60) : beforeClock, action);
    } finally { r.close(); }
  }
});

test('held and release overlays reserve the left hand during main attacks, movement and air', async () => {
  const api = await production(), C = api.CHARACTER_CHANNELS;
  for (const kind of ['shooter', 'dualies', 'slosher', 'charger', 'splatling', 'roller']) {
    const r = rig(api, kind);
    try {
      r.a.vel.set(1.5, 0, 1); r.a.grounded = false;
      for (let i = 0; i < (kind === 'slosher' ? 80 : 40); i++) { r.a.pos.addScaledVector(r.a.vel, 1 / 60); r.step(1 / 60, { sub: true, fire: kind !== 'slosher' || i === 0 }); r.a.ink = 100; }
      // Splattershot's verified post-shot sub lock can interrupt a simultaneous
      // sub hold. Releasing main fire must admit the still-held sub after 4F.
      if (kind === 'shooter' && !r.ch.bombHeld) {
        for (let i = 0; i < 4; i++) r.step(1 / 60, { sub: true, fire: false });
        assert.equal(r.a.weaponRunner.aimingSub, true, 'gameplay sub is admitted after the 4F lock');
        // Gameplay admission is exact; the held-bomb pose eases the free hand
        // into place over subsequent presentation frames.
        for (let i = 0; i < 4; i++) r.step(1 / 60, { sub: true, fire: false });
        for (let i = 0; i < 36 && r.ch.P[C.IKL] >= .01; i++) r.step(1 / 60, { sub: true, fire: false });
      }
      assert.equal(r.ch.bombHeld, true); assert.ok(r.ch.P[C.IKL] < .01, kind);
      r.step(1 / 60, { subReleased: true, fire: true });
      r.step(1 / 60); // #1037 use tick ends the held visual and begins recovery
      assert.equal(r.ch.bomb.group.visible, false); assert.ok(r.ch.P[C.IKL] < .01, kind);
      assert.ok(r.ch.P[C.FARML] > -1, kind);
      r.a.weaponRunner.reset(); r.a.grounded = true;
      for (let i = 0; i < 80; i++) r.step();
      assert.equal(api.bombMotionSnapshot(r.ch).throwing, false);
    } finally { r.close(); }
  }
});

test('zero dt pauses bomb clocks and variable render intervals keep the real 60Hz release trace identical', async () => {
  const api = await production(), T = api.CHARACTER_TIMERS;
  const paused = rig(api);
  try {
    for (let i = 0; i < 20; i++) paused.step(1 / 60, { sub: true });
    const t = paused.ch.t, heldAge = paused.ch.bombT;
    for (let i = 0; i < 10; i++) paused.step(0, { sub: true });
    assert.equal(paused.ch.t, t); assert.equal(paused.ch.bombT, heldAge);
    paused.step(1 / 60, { subReleased: true });
    const age = paused.ch.tr[T.T_THROW], pose = Array.from(paused.ch.P);
    for (let i = 0; i < 10; i++) paused.step(0);
    assert.equal(paused.ch.tr[T.T_THROW], age);
    assert.ok(Array.from(paused.ch.P).every((value, i) => Math.abs(value - pose[i]) < 1e-7),
      'native Float32 torso rebakes have at most roundoff; bomb clock and arm curve do not advance');
  } finally { paused.close(); }
  const traces = [];
  for (const intervals of [Array(120).fill(1 / 60), Array(60).fill(1 / 30), Array(240).fill(1 / 120), Array(50).fill([.037, .009, .023, .011]).flat()]) {
    const r = rig(api, 'dualies'), clock = new api.FixedClock(), rows = []; let ticks = 0;
    try {
      for (const dt of intervals) {
        clock.advance(dt, fixedDt => {
          if (ticks >= 120) return;
          ticks++; r.step(fixedDt, { sub: ticks <= 20, subReleased: ticks === 21 });
          rows.push({ pose: Array.from(r.ch.P), clock: r.ch.tr[T.T_THROW], bombHeld: r.ch.bombHeld,
            throw: api.bombMotionSnapshot(r.ch).throwing, left: r.ch.bones.handL.getWorldPosition(new api.THREE.Vector3()).toArray(),
            muzzle: r.ch.getMuzzle(new api.THREE.Vector3()).toArray(), launches: r.projectiles.bombs.length });
        });
      }
      assert.equal(rows.length, 120); traces.push(rows);
    } finally { r.close(); }
  }
  for (let i = 1; i < traces.length; i++) assert.deepEqual(traces[i], traces[0]);
});

test('release and per-frame preview sample native rig without changing any live pose, feet, weapon, root or secondary state', async () => {
  const api = await production();
  for (const kind of ['shooter', 'dualies', 'slosher', 'charger', 'splatling', 'roller']) {
    const r = rig(api, kind); let flowEvents = 0;
    const previousLevel = api.G.level, previousPhysics = api.G.physics;
    const stop = api.on('actor:flow', event => { if (event.actor === r.a) flowEvents++; });
    try {
      api.emit('turf', { actor: r.a, area: api.profile.flow.threshold / api.profile.flow.weights.turf + 1 });
      api.emit('splatted', { attacker: r.a, victim: { team: 1, s3: {} } });
      assert.equal(r.a.s3.flow.active, true); assert.equal(flowEvents, 1);
      const calls = countCalls(r.ch);
      r.a.vel.set(1.8, 0, 2.9);
      for (let i = 0; i < 30; i++) {
        r.a.pos.addScaledVector(r.a.vel, 1 / 60); r.a.yaw = .4 + i * .004;
        r.step(1 / 60, { sub: true, fire: kind === 'slosher' && i === 0 });
        r.a.ink = 100;
        const before = preservedRig(r, api, true), beforeCalls = { ...calls }, beforeEvents = flowEvents;
        const preview = new api.THREE.Vector3(0, 1.35, 0);
        api.bombPreviewPosition(r.a, preview);
        assert.deepEqual(preservedRig(r, api, true), before, kind + ' preview preserves the complete live native rig and physics scratch');
        assert.deepEqual(calls, beforeCalls, 'preview performs no update, animation or secondary simulation');
        assert.equal(flowEvents, beforeEvents);
        assert.ok(preview.distanceTo(r.a.pos) < 1.25, `sample is reachable by this native model ${kind} frame${i}: physical=${preview.distanceTo(r.a.pos)} rendered=${preview.distanceTo(r.ch.root.position)}`);
      }
      const before = preservedRig(r, api), beforeCalls = { ...calls }, preview = api.bombPreviewPosition(r.a, new api.THREE.Vector3());
      r.projectiles.updateArc(r.a, true);
      assert.deepEqual(preservedRig(r, api), before, 'actual native arc path does not mutate Character/runner/Flow');
      assert.deepEqual(calls, beforeCalls);
      if (r.a.weapon.sub === 'curling') {
        const forecast=r.projectiles._s3ThrowPrediction;
        assert.equal(forecast?.kind,'curling','the production Curling forecast is owned by the current predictor');
        // This pose-only VM has no stage collision triangles. Curling must
        // not fabricate a floor or an explosion when its puck exits this
        // empty-world physics boundary. Real grounded explosion forecasts are
        // exercised separately with collision-enabled kit fixtures.
        assert.equal(api.G.level.blocks.length,0,'pose-only fixture contains no real surface');
        assert.equal(r.projectiles.arcLine.visible,true,'Curling still shows its observed flight trajectory');
        if (forecast?.complete) {
          assert.equal(forecast.outcome,'explosion','a claimed Curling endpoint is a real burst');
          assert.equal(r.projectiles.arcRing.visible,true,'confirmed blast gets a marker');
        } else {
          assert.ok(['out-of-bounds','no-contact'].includes(forecast?.outcome),
            'no-contact Curling cannot claim a resolved blast: '+forecast?.outcome);
          assert.equal(r.projectiles.arcRing.visible,false,'unknown blast location must not receive a ring');
        }
        assert.ok(new api.THREE.Vector3().fromBufferAttribute(r.projectiles.arcGeo.getAttribute('position'),0).distanceTo(preview)<1e-6,
          'Curling guide begins at the same actual native release sample');
        // Keep the empty-world outcome contract above. In this same moved,
        // Flow-active roller rig, separately confirm a real-floor forecast
        // before the normal paid release below; geometry/cadence have their
        // own native-guide suite, so no buffer-quality oracle is duplicated.
        api.G.level = new api.Level({
          bounds: { minX: -400, maxX: 400, minZ: -400, maxZ: 400 },
          spawnPads: [[-390, 0, 0], [390, 0, 0]], spawnBarrier: 0, half: [],
          single: [{ kind: 'box', min: [-400, -1, -400], max: [400, 0, 400] }],
        });
        api.G.physics = new api.Physics(api.G.level);
        const groundedBefore = preservedRig(r, api);
        r.projectiles.updateArc(r.a, true);
        assert.equal(r.projectiles._s3ThrowPrediction?.complete, true,
          'moved Flow-active Curling release has a confirmed real-floor explosion');
        assert.equal(r.projectiles._s3ThrowPrediction.outcome, 'explosion');
        assert.equal(r.projectiles._s3ThrowPrediction.firstImpact?.kind, 'world');
        assert.equal(r.projectiles.arcRing.visible, true);
        assert.ok(r.projectiles._s3ThrowPrediction.origin.distanceTo(preview) < 1e-12,
          'confirmed floor guide uses the same live native release sample');
        assert.deepEqual(preservedRig(r, api), groundedBefore,
          'confirmed floor preview preserves the moved Flow-active native rig');
        assert.deepEqual(calls, beforeCalls,
          'confirmed floor preview adds no Character tick, secondary update or native Character RNG call');

      } else {
        assert.equal(r.projectiles.arcLine.visible, true, 'other held bombs retain their native trajectory guide');
        const attribute = r.projectiles.arcGeo.getAttribute('position');
        assert.ok(new api.THREE.Vector3().fromBufferAttribute(attribute, 0).distanceTo(preview) < 1e-7,
          'actual drawn native arc starts at the same native release sample');
      }
      // Trigger and launch in the real runner, with no intervening pose update.
      api.G.projectiles = r.projectiles;
      r.a.weaponRunner.update(1 / 60, { subReleased: true });
      assert.equal(r.projectiles.bombs.length, 0, 'no same-tick launch under #1037');
      r.a.weaponRunner.update(1 / 60, {});
      assert.equal(r.projectiles.bombs.length, 1);
      assert.ok(r.projectiles.bombs[0].pos.distanceTo(preview) < 1e-12, 'preview and creation use the same pose and physical origin');
      assert.deepEqual(calls, beforeCalls, 'actual source throw samples without an extra Character tick');
      assert.equal(flowEvents, 1, 'Flow is not reactivated or extended by preview/release sampling');
    } finally {
      try { stop(); r.close(); }
      finally { api.G.level = previousLevel; api.G.physics = previousPhysics; }
    }
  }
});

test('pose-only release and preview never query or advance actual native Physics', async () => {
  const api = await production(), physics = api.G.physics;
  for (const kind of ['shooter', 'dualies', 'slosher', 'charger', 'splatling', 'roller']) {
    const r = rig(api, kind), methods = new Map(), calls = {};
    try {
      r.step(1 / 60, { sub: true });
      for (const name of ['raycast', 'segment', 'collideBody', 'groundProbe']) {
        const native = physics[name]; methods.set(name, native); calls[name] = 0;
        physics[name] = function (...args) { calls[name]++; return native.apply(this, args); };
      }
      let before = preservedRig(r, api, true);
      for (let i = 0; i < 8; i++) api.bombPreviewPosition(r.a, new api.THREE.Vector3());
      assert.deepEqual(preservedRig(r, api, true), before);
      r.ch.trigger('throw'); before = preservedRig(r, api, true);
      api.bombReleasePosition(r.a, new api.THREE.Vector3());
      assert.deepEqual(preservedRig(r, api, true), before);
      assert.ok(Object.values(calls).every(n => n === 0), kind + ' pose sampling must never call native Physics');
    } finally {
      for (const name of methods.keys()) delete physics[name];
      r.close();
    }
  }
  // Projectiles.updateArc itself intentionally uses native segment/raycast
  // scratch. Those reads remain native; they are separate from pose sampling.
});

test('preview preserves native null/show/dead guards and hidden, form, opt-out fallback candidates', async () => {
  const api = await production(), r = rig(api);
  try {
    r.step(1 / 60, { sub: true });
    for (const [actor, show] of [[null, true], [r.a, false]]) {
      r.projectiles.updateArc(actor, show);
      assert.equal(r.projectiles.arcLine.visible, false); assert.equal(r.projectiles.arcRing.visible, false);
    }
    r.a.alive = false; r.projectiles.updateArc(r.a, true);
    assert.equal(r.projectiles.arcLine.visible, false); r.a.alive = true;
    const outer = new api.THREE.Group(); outer.add(api.G.scene);
    for (const mode of ['hidden', 'parent-hidden', 'ancestor-hidden', 'squid', 'disabled', 'missing-character', 'missing-bomb', 'not-aiming', 'dance', 'special', 'superjump', 'disposed']) {
      const original = { character: r.a.character, bomb: r.ch.bomb };
      if (mode === 'hidden') r.ch.root.visible = false;
      if (mode === 'parent-hidden') api.G.scene.visible = false;
      if (mode === 'ancestor-hidden') outer.visible = false;
      if (mode === 'squid') r.a.form = 'squid';
      if (mode === 'disabled') r.ch.s3BombMotionEnabled = false;
      if (mode === 'missing-character') r.a.character = null;
      if (mode === 'missing-bomb') r.ch.bomb = null;
      if (mode === 'not-aiming') r.a.weaponRunner.aimingSub = false;
      if (mode === 'dance') r.ch.dance = 'victory';
      if (mode === 'special') r.a.specialActive = { id: 'storm', t: 0, phase: 'throw' };
      if (mode === 'superjump') r.a.superJumpState = { phase: 'prep', t: 0 };
      if (mode === 'disposed') r.ch.dispose();
      const candidate = r.a.pos.clone(); candidate.y += 1.35;
      const expected = Array.from(candidate.toArray());
      api.bombPreviewPosition(r.a, candidate);
      assert.deepEqual(Array.from(candidate.toArray()), expected, mode);
      r.ch.root.visible = true; api.G.scene.visible = true; outer.visible = true; r.a.form = 'kid'; r.ch.s3BombMotionEnabled = true;
      r.a.character = original.character; r.ch.bomb = original.bomb; r.a.weaponRunner.aimingSub = true;
      r.ch.dance = null; r.a.specialActive = r.a.superJumpState = null;
    }
    outer.remove(api.G.scene);
  } finally { r.close(); }
});

test('moving real throw tick has the same walking contacts, cadence and root velocity as the unsampled control', async () => {
  const api = await production(), traces = [];
  for (const sampling of [false, true]) {
    api.G.time = 0;
    const r = rig(api, 'slosher'), calls = countCalls(r.ch), rows = [];
    let volleys = 0;
    r.projectiles.fireSlosh = () => { volleys++; };
    if (!sampling) r.projectiles.throwBomb = () => {};
    try {
      r.a.vel.set(1.8, 0, 2.9);
      for (let i = 0; i < 65; i++) {
        r.a.pos.addScaledVector(r.a.vel, 1 / 60); r.a.yaw = .4 + i * .004;
        r.a.ink = 100;
        r.step(1 / 60, { sub: i < 20, subReleased: i === 20, fire: i === 13 || i === 30 });
        rows.push({ feet: Array.from(r.ch.feet, fields), root: fields({ rp: r.ch.rp, rv: r.ch.rv, ra: r.ch.ra,
          prevYaw: r.ch.prevYaw, yawRate: r.ch.yawRate, phase: r.ch.phase, cadence: r.ch.cad, moving: r.ch.moving }),
          pose: Array.from(r.ch.P), springs: Array.from(r.ch.sp), hair: Array.from(r.ch.hv),
          clocks: Array.from(r.ch.tr), calls: { ...calls }, volleys });
        rows.at(-1).motions = Object.fromEntries(DETAIL_HOOKS.map(([module, snapshot]) => [module, JSON.parse(JSON.stringify(api[snapshot](r.ch)))]));
      }
      assert.equal(rows[20].volleys, 0, 'the concurrent main request is rejected by the production sub owner');
      assert.equal(volleys, 1, 'one later legal Slosher request fires without being duplicated by sampling');
      assert.equal(calls.update, 65); assert.equal(calls._trackRoot, 65); assert.equal(calls._updateFeet, 65);
      assert.equal(calls._animWeapon, 65); assert.equal(calls._updateHair, 65);
      assert.ok(rows[20].root.moving, 'throw tick remains a real moving step');
      assert.ok(Math.hypot(...rows[20].root.rv) > 1, 'native root velocity is retained');
      traces.push(rows);
    } finally { r.close(); }
  }
  assert.deepEqual(traces[1], traces[0], 'sampling changes no native gait/contact/impulse trace on the release tick or its recovery');
});

test('pose sampling restores the live rig and sampler after a native limb-solver exception', async () => {
  const api = await production(), r = rig(api, 'dualies');
  try {
    r.step(1 / 60, { sub: true });
    const previous = r.ch._solveLimb;
    r.ch._solveLimb = () => { throw Error('controlled native solver failure'); };
    const before = preservedRig(r, api);
    assert.throws(() => api.bombPreviewPosition(r.a, new api.THREE.Vector3()), /controlled native solver failure/);
    assert.deepEqual(preservedRig(r, api), before, 'transaction rolls back partly changed bones/IK/head/feet');
    delete r.ch._solveLimb;
    assert.equal(r.ch._solveLimb, previous);
    const origin = api.bombPreviewPosition(r.a, new api.THREE.Vector3());
    assert.ok(origin.toArray().every(Number.isFinite), 'the same reusable sampler remains usable after rollback');
    r.step();
  } finally { r.close(); }
});

// Historical fallback remains installed for legacy/native preview consumers.
// Modern live aiming and Curling/explosion forecasts are separately asserted
// by bomb-kit-fidelity against actual release and burst events.
function nativeArcCompat(projectiles, actor, visible) {
  const native=Object.getPrototypeOf(projectiles)[Symbol.for('inkwave.s3.throw-prediction.native-arc.v1')];
  assert.equal(typeof native,'function','historical native arc delegate is retained');
  return native.call(projectiles,actor,visible);
}

test('native drawn arc follows actual bomb origin, velocity and gravity at every two 60Hz ticks without advancing live clocks', async () => {
  const api = await production(), r = rig(api), waterY = api.PLAYER.waterY;
  try {
    api.PLAYER.waterY = -10000; // no water removal in this collision-free trajectory fixture
    r.a.yaw = .64; r.a.pitch = -.19;
    for (let i = 0; i < 40; i++) r.step(1 / 60, { sub: true });
    const before = preservedRig(r, api), calls = countCalls(r.ch);
    nativeArcCompat(r.projectiles, r.a, true);
    assert.deepEqual(preservedRig(r, api), before);
    assert.ok(Object.values(calls).every(count => count === 0));
    const vertices = r.projectiles.arcGeo.getAttribute('position');
    const drawn = Array.from({ length: r.projectiles.arcGeo.drawRange.count }, (_, i) =>
      [vertices.getX(i), vertices.getY(i), vertices.getZ(i)]);
    assert.equal(drawn.length, 64, 'actual native BufferAttribute draw supplies the complete collision-free arc');
    api.G.projectiles = r.projectiles;
    r.a.weaponRunner.update(1 / 60, { subReleased: true });
    r.a.weaponRunner.update(1 / 60, {});
    const bomb = r.projectiles.bombs[0];
    assert.deepEqual(drawn[0], Array.from(bomb.pos.toArray(), Math.fround));
    const launchVelocity = Array.from(bomb.vel.toArray());
    // The player can start another real aim while the previous bomb flies.
    // Processing that input at dt=0 does not advance Character or bomb clocks.
    r.a.weaponRunner.update(0, { sub: true });
    const live = preservedRig(r, api), rows = [{ tick: 0, vertex: drawn[0], actual: Array.from(bomb.pos.toArray()) }];
    for (let tick = 1; tick <= 126; tick++) {
      const beforeBomb = fields(bomb), beforeCalls = { ...calls };
      nativeArcCompat(r.projectiles, r.a, true);
      assert.deepEqual(fields(bomb), beforeBomb, 'preview does not advance existing bomb velocity, age, fuse or origin');
      assert.deepEqual(preservedRig(r, api), live, 'preview preserves Character/runner/root/feet/Flow clocks');
      assert.deepEqual(calls, beforeCalls);
      r.projectiles._updateBombs(1 / 60);
      assert.equal(r.projectiles.bombs.length, 1); assert.equal(bomb.fuse, -1);
      if (tick % 2 === 0) {
        const vertex = tick / 2, actual = Array.from(bomb.pos.toArray());
        assert.deepEqual(drawn[vertex], actual.map(Math.fround), 'native drawn arc vertex equals actual two-tick native bomb integration');
        rows.push({ tick, vertex: drawn[vertex], actual });
      }
    }
    assert.ok(Math.abs(bomb.age - 126 / 60) < 1e-12);
    assert.ok(Math.abs(bomb.vel.y - (launchVelocity[1] - api.SUB.bomb.gravity * 126 / 60)) < 1e-10);
    if (process.env.INKWAVE_BOMB_EVIDENCE) {
      const destination = fs.realpathSync(process.env.INKWAVE_BOMB_EVIDENCE);
      assert.ok(destination.startsWith('/mnt/workspace/.dev-state/agent-work/evidence/'));
      const file = path.join(destination, 'arc-trajectory.json'), pending = file + '.pending';
      fs.writeFileSync(pending, JSON.stringify({ gravity: api.SUB.bomb.gravity, hz: 60, ticksPerVertex: 2, launchVelocity, rows }, null, 2) + '\n');
      fs.renameSync(pending, file);
    }
  } finally { api.PLAYER.waterY = waterY; r.close(); }
});

// Issue #798: continuous movement and aim share a bounded local presentation
// refresh cadence. Discontinuities still delegate to the unchanged native path.
test('issue 798: aiming micro-drift reuses the cached arc without new collision queries', async () => {
  const api = await production(), r = rig(api);
  const waterY = api.PLAYER.waterY, originalPhysics = api.G.physics;
  try {
    api.PLAYER.waterY = -10000;
    r.a.yaw = 0.64; r.a.pitch = -0.19;
    for (let i = 0; i < 40; i++) r.step(1 / 60, { sub: true });
    nativeArcCompat(r.projectiles, r.a, true);
    const attribute = r.projectiles.arcGeo.getAttribute('position');
    const landedBefore = r.projectiles._arcCache.landed;
    let segments = 0;
    const physics = api.G.physics, native = physics.segment;
    physics.segment = function (...args) { segments++; return native.apply(this, args); };
    try {
      // Hold G.time inside one throttle interval and drift aim/position by
      // less than the quantization epsilon: no native recompute may run.
      const drift = 0.001;
      for (let i = 0; i < 10; i++) {
        r.a.pos.x += drift; r.a.pos.z += drift;
        r.a.aimYaw += drift * 0.01; r.a.aimPitch += drift * 0.005;
        nativeArcCompat(r.projectiles, r.a, true);
        assert.equal(segments, 0, 'micro drift within one interval must not query Physics');
        assert.equal(r.projectiles.arcLine.visible, true, 'cached guide stays visible every frame');
        assert.equal(r.projectiles.arcRing.visible, landedBefore, 'landing marker follows the cached result');
      }
      const colorBefore = Array.from(r.projectiles.arcLine.material.color.toArray());
      const ringScaleBefore = r.projectiles.arcRing.scale.x;
      r.a.color.setRGB(0.12, 0.35, 0.7);
      api.G.time += 0.01;
      nativeArcCompat(r.projectiles, r.a, true);
      assert.equal(segments, 0, 'live presentation refresh does not query Physics');
      assert.notDeepEqual(Array.from(r.projectiles.arcLine.material.color.toArray()), colorBefore,
        'cached guide color follows current actor ink/color state');
      assert.notEqual(r.projectiles.arcRing.scale.x, ringScaleBefore, 'ring pulse follows current presentation time');
      // A large throw-parameter change must recompute through the native path.
      r.a.pos.x += 5; r.a.aimYaw += 0.5;
      const beforeVertices = Array.from({ length: r.projectiles.arcGeo.drawRange.count },
        (_, i) => [attribute.getX(i), attribute.getY(i), attribute.getZ(i)]);
      nativeArcCompat(r.projectiles, r.a, true);
      assert.ok(segments > 0, 'large aim/position change recomputes through native Physics');
      assert.ok(segments <= 126, 'one recompute still runs at most one native preview pass');
      const afterVertices = Array.from({ length: r.projectiles.arcGeo.drawRange.count },
        (_, i) => [attribute.getX(i), attribute.getY(i), attribute.getZ(i)]);
      assert.notDeepEqual(afterVertices, beforeVertices, 'large motion moves the drawn guide');
      // Advancing past the throttle interval recomputes even when the native
      // exact-value cache would still hit: drift again so both the wrapper
      // interval and the native inputs change, then confirm the native pass.
      r.a.pos.x += 0.2; r.a.aimYaw += 0.02;
      api.G.time += ARC_PREVIEW_MIN_INTERVAL_S + 1 / 60;
      const count = segments;
      nativeArcCompat(r.projectiles, r.a, true);
      assert.equal(segments, count, 'ordinary cadence retains one cached draw after the previous refresh');
      r.a.pos.x += 0.01; r.a.aimYaw += 0.01; api.G.time += 1 / 60;
      nativeArcCompat(r.projectiles, r.a, true);
      assert.ok(segments > count, 'the following bounded tick refreshes the guide through the native path');
      // Aiming off hides the guide through the native guard and resets state.
      nativeArcCompat(r.projectiles, r.a, false);
      assert.equal(r.projectiles.arcLine.visible, false);
      // Re-show has no wrapper throttle state. Invalidate the underlying exact
      // native cache too, so this proves the show path reaches Physics again.
      r.projectiles._arcCache.physics = null;
      const beforeShow = segments;
      nativeArcCompat(r.projectiles, r.a, true);
      assert.ok(segments > beforeShow, 'show after hide refreshes through native Physics');

      // Actor, Physics instance and throw-speed changes retain immediate guards.
      const other = rig(api);
      try {
        r.projectiles._arcCache.physics = null;
        const beforeActor = segments;
        nativeArcCompat(r.projectiles, other.a, true);
        assert.ok(segments > beforeActor, 'actor change refreshes through native Physics');
      } finally { other.close(); }
      const previousPhysics = api.G.physics, changedPhysics = new api.Physics(api.G.level);
      const changedSegment = changedPhysics.segment;
      changedPhysics.segment = function (...args) { segments++; return changedSegment.apply(this, args); };
      api.G.physics = changedPhysics;
      const beforePhysics = segments;
      nativeArcCompat(r.projectiles, r.a, true);
      assert.ok(segments > beforePhysics, 'Physics instance change refreshes through native Physics');
      api.G.physics = previousPhysics;
      const oldThrowSpeed = api.SUB.bomb.throwSpeed;
      api.SUB.bomb.throwSpeed = oldThrowSpeed + 0.1;
      const beforeThrowSpeed = segments;
      nativeArcCompat(r.projectiles, r.a, true);
      assert.ok(segments > beforeThrowSpeed, 'throw-speed parameter change above epsilon refreshes');
      api.SUB.bomb.throwSpeed = oldThrowSpeed;
      // Actual bomb creation still uses the live pose, never the cached line.
      api.G.projectiles = r.projectiles;
      r.a.weaponRunner.update(1 / 60, { subReleased: true });
      r.a.weaponRunner.update(1 / 60, {});
      assert.equal(r.projectiles.bombs.length, 1, 'actual bomb gameplay is unchanged by the preview budget');
    } finally {
      physics.segment = native;
    }
  } finally {
    api.G.physics = originalPhysics;
    api.PLAYER.waterY = waterY;
    r.close();
  }
});

test('issue 798: installed native updateArc bounds walking and continuous aim queries at 30/60/120/144 Hz', async t => {
  const api = await production(), waterY = api.PLAYER.waterY, originalPhysics = api.G.physics;
  const originalThrowSpeed = api.SUB.bomb.throwSpeed, rows = [];
  const installStamp = Symbol.for('inkwave.s3.arc-preview-performance.install.v1');
  assert.equal(api.Projectiles.prototype[installStamp], true, 'the production Projectiles updater has the budget wrapper installed');
  api.PLAYER.waterY = -10000;
  try {
    for (const mode of ['walking', 'aim']) for (const hz of [30, 60, 120, 144]) {
      const r = rig(api), physics = api.G.physics, nativeSegment = physics.segment;
      let queries = 0, lastQueryTime = NaN;
      const refreshTimes = [];
      physics.segment = function (...args) {
        queries++;
        if (api.G.time !== lastQueryTime) {
          refreshTimes.push(api.G.time);
          lastQueryTime = api.G.time;
        }
        return nativeSegment.apply(this, args);
      };
      const frames = hz, dt = 1 / hz;
      let maximumFrameQueries = 0, maximumCacheAge = 0, cumulativeCacheAge = 0;
      try {
        for (let frame = 0; frame < frames; frame++) {
          const before = queries;
          api.G.time += dt;
          if (mode === 'walking') r.a.pos.x += 4.32 * dt;
          else r.a.aimYaw += 1.2 * dt;
          nativeArcCompat(r.projectiles, r.a, true);
          const frameQueries = queries - before;
          maximumFrameQueries = Math.max(maximumFrameQueries, frameQueries);
          assert.ok(frameQueries <= 126, `${mode} ${hz}Hz frame ${frame} must stay within one native preview pass`);
          if (frameQueries) assert.equal(frameQueries, 126, 'empty-space native preview performs its real 126 segment queries');
          assert.ok(refreshTimes.length > 0, 'native Physics.segment queries were observed');
          const age = api.G.time - refreshTimes[refreshTimes.length - 1];
          maximumCacheAge = Math.max(maximumCacheAge, age);
          cumulativeCacheAge += age;
          assert.ok(age <= ARC_PREVIEW_MIN_INTERVAL_S + dt + 1e-9,
            `${mode} ${hz}Hz cached guide age stays within the 30Hz budget plus one render sample`);
        }
        for (let i = 1; i < refreshTimes.length; i++) {
          assert.ok(refreshTimes[i] - refreshTimes[i - 1] >= ARC_PREVIEW_MIN_INTERVAL_S - 1e-9,
            `${mode} ${hz}Hz continuous input cannot refresh above 30Hz`);
        }
        const expectedBudget = Math.min(30, hz / 2);
        assert.ok(refreshTimes.length >= expectedBudget - 2 && refreshTimes.length <= expectedBudget,
          `${mode} ${hz}Hz refreshes=${refreshTimes.length}; times=${JSON.stringify(refreshTimes)}; expected near ${expectedBudget}`);
        assert.ok(queries <= frames * 126 / 2,
          `${mode} ${hz}Hz reduces actual continuous-input collision queries by at least half`);
        assert.ok(cumulativeCacheAge <= frames * (ARC_PREVIEW_MIN_INTERVAL_S + dt + 1e-9),
          `${mode} ${hz}Hz cumulative sampled cache age stays bounded`);
        assert.equal(queries, refreshTimes.length * 126, 'measured queries come from actual native preview passes');
        rows.push({ mode, renderHz: hz, seconds: frames / hz, nativeRefreshes: refreshTimes.length,
          segmentQueries: queries, maxQueriesPerRenderFrame: maximumFrameQueries,
          maxCacheAgeSeconds: maximumCacheAge, cumulativeSampledCacheAgeSeconds: cumulativeCacheAge });
      } finally {
        physics.segment = nativeSegment;
        r.close();
      }
    }
    t.diagnostic(JSON.stringify(rows));
  } finally {
    api.G.physics = originalPhysics;
    api.SUB.bomb.throwSpeed = originalThrowSpeed;
    api.PLAYER.waterY = waterY;
  }
});

test('a duplicate installer from a different VM realm preserves the original prototype hooks and live helper state', async () => {
  const api = await production(), r = rig(api, 'dualies');
  const otherContext = vm.createContext({}), modules = new Map();
  const load = file => {
    if (!modules.has(file)) modules.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'),
      { context: otherContext, identifier: file }));
    return modules.get(file);
  };
  const duplicate = load(path.join(ROOT, 'patches/splatoon3/runtime/bomb-motion.mjs'));
  await duplicate.link((specifier, from) => load(path.resolve(path.dirname(from.identifier), specifier))); await duplicate.evaluate();
  try {
    assert.ok(Object.hasOwn(api.Character.prototype, Symbol.for('inkwave.s3.bomb-motion.install.v1')));
    assert.ok(Object.hasOwn(api.WeaponRunner.prototype, Symbol.for('inkwave.s3.bomb-motion.reset.v1')));
    const hooks = Object.fromEntries(['trigger', '_updateStates', '_buildPose', '_poseThrow', '_poseSubAim', 'setWeapon', 'setVisible', 'dispose']
      .map(name => [name, api.Character.prototype[name]])), reset = api.WeaponRunner.prototype.reset;
    for (let i = 0; i < 20; i++) r.step(1 / 60, { sub: true });
    duplicate.namespace.installBombMotion(api);
    for (const [name, hook] of Object.entries(hooks)) assert.equal(api.Character.prototype[name], hook, name + ' is not redecorated');
    assert.equal(api.WeaponRunner.prototype.reset, reset, 'the original Runner reset hook is not redecorated');
    assert.deepEqual(JSON.parse(JSON.stringify(duplicate.namespace.bombMotionSnapshot(r.ch))), JSON.parse(JSON.stringify(api.bombMotionSnapshot(r.ch))));
    const before = preservedRig(r, api), first = api.bombPreviewPosition(r.a, new api.THREE.Vector3());
    const second = duplicate.namespace.bombPreviewPosition(r.a, new api.THREE.Vector3());
    assert.ok(second.distanceTo(first) < 1e-12); assert.deepEqual(preservedRig(r, api), before);
    for (let ready = 0; ready < 5; ready++) r.step(1 / 60, { sub: true });
    r.step(1 / 60, { subReleased: true });r.step(1 / 60);
    assert.equal(r.projectiles.bombs.length, 1);
    assert.equal(duplicate.namespace.bombMotionSnapshot(r.ch).throwing, true, 'second-realm helper reads the actual first-installer state');
    const original = api.bombReleasePosition(r.a, new api.THREE.Vector3());
    const crossRealm = duplicate.namespace.bombReleasePosition(r.a, new api.THREE.Vector3());
    assert.ok(original.distanceTo(crossRealm) < 1e-12);
    r.a.weaponRunner.reset(); assert.equal(duplicate.namespace.bombMotionSnapshot(r.ch).throwing, false);
  } finally { r.close(); }
});

test('native release sampling never invokes a composed left support-hand correction', async () => {
  const api = await production(), corrections = new WeakMap();
  for (const kind of ['shooter', 'dualies', 'slosher', 'charger', 'splatling', 'roller']) {
    const r = rig(api, kind), solve = r.ch._solveLimb;
    r.ch._solveLimb = function (limb, ...args) {
      if (limb === this.limbs.armL) corrections.set(this, (corrections.get(this) || 0) + 1);
      return solve.call(this, limb, ...args);
    };
    try {
      r.step(1 / 60, { sub: true });
      const before = corrections.get(r.ch) || 0;
      for (let i = 0; i < 10; i++) api.bombPreviewPosition(r.a, new api.THREE.Vector3());
      assert.equal(corrections.get(r.ch) || 0, before, kind + ' sample keeps left-hand support solver free');
      api.G.projectiles = r.projectiles; r.a.weaponRunner.update(0, { subReleased: true });
      assert.equal(corrections.get(r.ch) || 0, before, kind + ' source release does not mutate the support addon WeakMap');
    } finally { r.close(); }
  }
});

test('admission cancellation preserves paired native throw clocks through hide, dance and lifetime events', async () => {
  const api = await production(), T = api.CHARACTER_TIMERS;
  for (const hz of [30, 60, 120]) for (const action of ['hide', 'ancestor', 'dance', 'form', 'reset', 'runner-reset', 'death', 'swap', 'dispose']) {
    const baseline = rig(api, 'dualies', false), r = rig(api, 'dualies');
    try {
      for (const x of [baseline, r]) {
        for (let ready = 0; ready < Math.ceil(hz * 5 / 60) + 1; ready++) x.step(1 / hz, { sub: true });
        x.step(1 / hz, { subReleased: true });for(let startup=0;startup<Math.ceil(hz/60);startup++)x.step(1 / hz);
        if (action === 'hide') x.ch.setVisible(false);
        if (action === 'ancestor') api.G.scene.visible = false;
        if (action === 'dance') x.ch.setDance('future-custom-presentation');
        if (action === 'form') x.a.form = 'squid';
        if (action === 'reset') x.a.reset();
        if (action === 'runner-reset') x.a.weaponRunner.reset();
        if (action === 'death') x.a.splat(null, 'clock regression');
        if (action === 'swap') x.a.setWeapon('slosher');
        if (action === 'dispose') x.ch.dispose();
      }
      assert.deepEqual(Array.from(r.ch.tr), Array.from(baseline.ch.tr), `${action}: event clocks match Bomb-disabled production`);
      assert.equal(r.ch.bombT, baseline.ch.bombT, `${action}: ordinary native hold clock is preserved`);
      if (action === 'dispose') continue;
      for (let i = 0; i < 4; i++) {
        for (const x of [baseline, r]) x.a._finishFrame(i === 0 ? 0 : 1 / hz);
        assert.deepEqual(Array.from(r.ch.tr), Array.from(baseline.ch.tr), `${action}: every ordinary Float32 timer progresses natively`);
        assert.equal(r.ch.bombT, baseline.ch.bombT, `${action}: ordinary hold age progresses natively`);
      }
      assert.equal(api.bombMotionSnapshot(r.ch).throwing, false);
      assert.equal(r.ch.bomb.group.visible, false);
      if (['hide', 'ancestor', 'dance', 'form'].includes(action)) {
        api.G.scene.visible = true; r.ch.setVisible(true); r.ch.setDance(null); r.a.form = 'kid';
        const age = r.ch.tr[T.T_THROW]; r.a._finishFrame(0);
        assert.equal(r.ch.tr[T.T_THROW], age);
        assert.equal(api.bombMotionSnapshot(r.ch).throwing, false, 'cancelled final recovery never reappears');
        assert.equal(r.ch.bombSwap, 0, 'obsolete throw age cannot hide the left pistol after cancellation');
        r.ch.root.updateMatrixWorld(true);
        assert.ok(drawnVertices(r.ch.weapon.left.pivot, api.THREE).length > 100);
        assert.ok(r.ch.ikErr.every(Number.isFinite));
        r.a.ink = 100; // a fresh actual release requires the native 70-ink cost
        for (let ready = 0; ready < Math.ceil(hz * 5 / 60) + 1; ready++) r.step(1 / hz, { sub: true });
        r.step(1 / hz, { subReleased: true });for(let startup=0;startup<Math.ceil(hz/60);startup++)r.step(1 / hz);
        assert.equal(api.bombMotionSnapshot(r.ch).throwing, true, `${action}: a fresh native event restarts owned presentation`);
      }
    } finally {
      api.G.scene.visible = true;
      if (action !== 'dispose') { baseline.close(); r.close(); }
    }
  }
});

test('admission bomb hold and read-only release preview resume after mapped Special while native fallbacks stay native', async () => {
  const api = await production(), T = api.CHARACTER_TIMERS, r = rig(api);
  try {
    r.a.weapon = { ...r.a.weapon, special: 'slam' }; r.a._startSpecial(); r.a._finishFrame(0);
    r.a.specialActive = null; r.a.grounded = true;
    r.step(1 / 60, { sub: true });
    assert.ok(r.ch.tr[T.T_LEAP] < 1.9); assert.equal(r.ch.bombHeld, true);
    const candidate = new api.THREE.Vector3(1, 2, 3), before = preservedRig(r, api, true);
    const preview = api.bombPreviewPosition(r.a, candidate.clone());
    assert.ok(preview.distanceTo(candidate) > .5); assert.deepEqual(preservedRig(r, api, true), before);
    for (let ready = 0; ready < 5; ready++) r.step(1 / 60, { sub: true });
    r.step(1 / 60, { subReleased: true });r.step(1 / 60);
    assert.equal(r.projectiles.bombs.length, 1); assert.equal(api.bombMotionSnapshot(r.ch).throwing, true);
    assert.equal(r.ch.tr[T.T_THROW], Math.fround(1 / 60));
    assert.ok(drawnVertices(r.projectiles.bombs[0].mesh, api.THREE).length > 100);
    assert.ok(r.ch.ikErr.slice(0, 2).every(v => v < .001));
    for (const mode of ['disabled', 'unmapped', 'detached']) {
      r.a.weaponRunner.aimingSub = true;
      if (mode === 'disabled') r.ch.s3SpecialMotionEnabled = false;
      if (mode === 'unmapped') { r.ch.s3SpecialMotionEnabled = true; r.a.specialActive = { id: 'slam', net: true }; r.a._finishFrame(0); }
      if (mode === 'detached') {
        r.a.specialActive = null; r.ch.actor = null; api.G.actors = []; api.G.scene.remove(r.ch.root);
        r.ch.update(0, { form: 'kid', grounded: true, subAim: true });
      }
      const native = preservedRig(r, api, true);
      assert.deepEqual(api.bombPreviewPosition(r.a, candidate.clone()).toArray(), candidate.toArray(), mode);
      assert.deepEqual(preservedRig(r, api, true), native, mode);
    }
  } finally { r.close(); }
});
