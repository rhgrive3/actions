// Real-source tests for the Splatoon 3 sub weapons.
//
// These run the ACTUAL adapted native modules (inkwave-public Actor,
// WeaponRunner, Projectiles, Physics, PaintSystem) through one VM, install the
// real production installer, then add installKitSubs exactly as the parent
// adapter hook does. Nothing here is a stand-in for the sub pipeline: the bombs
// are real Projectiles records, the flight/contact/fuse loop is the real
// `_updateBombs`, and the blast is the real `_explodeBomb`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {adaptKitSource as adaptSource} from './kit-composed-fixture.mjs';
import { KIT_SUBS, SUCTION, CURLING, registerKitSubs, kitSubFor, kitSubRelease, kitBombGravity, kitBombRadius, kitBombFxRadius, kitBombPaintRadius, kitBombDamageBands, kitBombDamageMax, kitBombDamageMin, kitBombTrail, kitBombFuseTotal, kitBombKeepsFuse, kitBombPacket, kitGhostBombAttach, ghostBombSpawning, withGhostBombSpawn, curlingChargeFraction, curlingThrowSpeed, curlingBlastParams, NATIVE_STORM_GRAVITY } from '../runtime/kit-subs.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = path.resolve(process.env.INKWAVE_UPSTREAM_SOURCE || path.join(ROOT, 'inkwave-public'));
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m || ''} ${a} ~ ${b}`);

// ---- spec-level facts that need no engine ------------------------------------

test('suction spec keeps 11.3.0 omissions explicitly unknown', () => {
  assert.equal(SUCTION.inkRecoverStop, 1);
  assert.equal(SUCTION.throwSpeed, 67.2);
  assert.equal(SUCTION.paintRadius, 5);
  assert.equal(SUCTION.damageInnerDistance, 4.6);
  assert.equal(SUCTION.damageOuterDistance, 8);
  assert.equal(SUCTION.damageMax, 180);
  assert.equal(SUCTION.damageMin, 30);
  assert.equal(SUCTION.fuse, null);
  assert.equal(SUCTION.fuseStatus, 'unknown-omitted');
  assert.equal(SUCTION.inkCost, null);
  assert.equal(SUCTION.gravity, null);
  assert.equal(SUCTION.fuseFallback, 2, '#1028 attached fuse is 120F / 2s');
  assert.equal(SUCTION.fuseFallbackStatus, 'community-verified');
});

test('curling charge uses SpawnSpeedZMaxCharge, never the gear tiers', () => {
  assert.equal(CURLING.maxChargeTime, 1);
  assert.equal(CURLING.burstFrame, 3.5);
  near(curlingThrowSpeed(0), 24, 'tap = SpawnSpeedZSpecUp.Low 0.40*60');
  near(curlingThrowSpeed(1), 12, 'full = SpawnSpeedZMaxCharge 0.20*60');
  assert.ok(curlingThrowSpeed(0.5) < CURLING.throwSpeedTiers.mid, 'must not climb into the gear ladder');
  assert.equal(curlingChargeFraction(99), 1);
  const lo = curlingBlastParams(0), hi = curlingBlastParams(1);
  assert.deepEqual([lo.paintRadius, lo.radius, lo.damageOuterDistance], [2.133, 5, 5]);
  assert.deepEqual([hi.paintRadius, hi.radius, hi.damageOuterDistance], [5, 8, 8]);
});

// ---- the real adapted runtime ------------------------------------------------

let cached;
async function production() {
  if (cached) return cached;
  const context = vm.createContext({ console, performance, URL });
  const modules = new Map();
  const load = (file) => {
    if (modules.has(file)) return modules.get(file);
    const raw = fs.readFileSync(file, 'utf8');
    const source = file.startsWith(SRC + path.sep) ? adaptSource(path.relative(SRC, file), raw) : raw;
    const m = new vm.SourceTextModule(source, {
      context, identifier: file,
      initializeImportMeta(meta) { meta.url = pathToFileURL(file).href; },
    });
    modules.set(file, m);
    return m;
  };
  // The build tree has src/ and patches/ as siblings. Map adapter-injected
  // `../../patches/...` specifiers (resolved against SRC/src) back to the repo.
  const map = (f) => (f.startsWith(path.join(SRC, 'patches') + path.sep)
    ? path.join(ROOT, path.relative(SRC, f))
    : f.startsWith(path.join(ROOT, 'inkwave-public') + path.sep)
      ? path.join(SRC, path.relative(path.join(ROOT, 'inkwave-public'), f))
      : f.startsWith(path.join(ROOT, 'src') + path.sep)
        ? path.join(SRC, path.relative(ROOT, f))
        : f);
  const entry = new vm.SourceTextModule(`
    export { install } from './patches/splatoon3/runtime/install.mjs';
    export { installKitSubs } from './patches/splatoon3/runtime/kit-subs.mjs';
    export * from './inkwave-public/src/core/ctx.js';
    export * from './inkwave-public/src/config.js';
    export * from './inkwave-public/src/game/actor.js';
    export * from './inkwave-public/src/game/weapons.js';
    export * from './inkwave-public/src/game/physics.js';
    export * from './inkwave-public/src/world/paint.js';
    export * from './inkwave-public/src/net/netmatch.js';
    export * as THREE from 'three';
  `, { context, identifier: path.join(ROOT, 'kit-subs-entry.mjs') });
  await entry.link((specifier, from) => {
    if (specifier === 'three') return load(path.join(SRC, 'vendor/three/build/three.module.js'));
    if (specifier.startsWith('three/addons/')) return load(path.join(SRC, 'vendor/three/jsm', specifier.slice('three/addons/'.length)));
    return load(map(path.resolve(path.dirname(from.identifier), specifier)));
  });
  await entry.evaluate();
  const ns = entry.namespace;
  const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'patches/splatoon3/profile.json'), 'utf8'));
  const api = ns.install(profile);
  // Exactly the parent handoff step, applied to the real installed composition.
  api.installKitSubs = ns.installKitSubs;
  ns.installKitSubs(api, profile);
  cached = api;
  // NetMatch is not part of the installed composition; take the real class straight
  // off the module namespace so the packet tests drive the shipped implementation.
  cached.NetMatch = ns.NetMatch;
  return api;
}

// A real level stub: the native Physics and the native PaintSystem splat math run
// against it. Only the GPU atlas upload is out of scope.
function ground(api, paintMode = 'native') {
  const { G, THREE } = api;
  // One real face so the native PaintSystem actually runs its face math on the
  // centre vector (`_rel.copy(center).sub(f.origin)`), proving the trail centre is
  // a genuine THREE.Vector3 and not a look-alike object.
  const faces = [{
    origin: new THREE.Vector3(0, 0, 0), n: new THREE.Vector3(0, 1, 0), atlas: {},
    u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1), su: 120, sv: 120, wall: false,
  }];
  const blocks = [{ aabbMin: { x: -60, y: -20, z: -60 }, aabbMax: { x: 60, y: 40, z: 60 }, origin: new THREE.Vector3(), faces: [0, 0, 0, 0, 0, 0] }];
  const level = {
    blocks, faces, atlas: { size: 256, data: new Uint8Array(256 * 256 * 4), set: () => {}, needsUpdate: false },
    queryBlocks: (x0, z0, x1, z1, out = []) => (out.length = 0, blocks.forEach((b, i) => out.push(i)), out),
    groundHeight: () => 0,
  };
  G.level = level;
  G.teamColors = [new THREE.Color('#ff8a14'), new THREE.Color('#2f5bff')];
  G.time = 0;
  G.actors = [];
  G.fx = null; G.audio = null; G.boss = null; G.netm = null; G.local = null;
  G.camera = { position: new THREE.Vector3(0, 6, 12) };
  G.physics = new api.Physics(level);
  // real PaintSystem.splat with the real level; only the renderer/atlas is absent
  const paint = Object.create(api.PaintSystem.prototype);
  paint.level = level; paint.size = 256; paint.cell = 0.5; paint.pad = 8; paint.maxDensity = 30;
  paint._qb = []; paint.atlas = level.atlas; paint.growing = []; paint.gridDirty = false;
  // 'native' runs the real PaintSystem.splat. Its density WRITE needs the GPU atlas
  // the constructor builds from a WebGL renderer, which this headless fixture cannot
  // provide, so 'record' mode is used by the transition tests below. Which mode each
  // test uses is stated explicitly; no test claims native density writing.
  if (paintMode === 'record') {
    const splats = [];
    paint.splat = (centre, radius, team, opts) => { splats.push({ centre: centre.clone(), radius, team, opts }); return 0; };
    paint.__splats = splats;
  }
  paint.grid = new Int32Array(1024 * 1024);
  G.paint = paint;
  return api;
}

function makeScene(api) {
  const scene = new api.THREE.Scene();
  const projectiles = new api.Projectiles(scene);
  return projectiles;
}

// Drives the REAL native _updateBombs, one 60 Hz tick at a time.
function tick(api, projectiles, seconds, hz = 60) {
  const dt = 1 / hz;
  const steps = Math.round(seconds * hz);
  for (let i = 0; i < steps; i++) { api.G.time += dt;for(const b of projectiles.bombs)if(b.ghost&&b._netPeer){b._netPeer.sim=(b._netBornTick??0)+b._netSteps;b._netPeer.tr=b._netBorn+(b._netSteps+1)*dt;b._netPeer.lastTs=b._netPeer.tr;}projectiles._updateBombs(dt); }
  return projectiles.bombs[0] || null;
}

test('the real adapted runtime installs kit subs and keeps one native list', async () => {
  const api = await production();
  ground(api);
  const { SUB, Projectiles } = api;
  assert.equal(typeof api.installKitSubs, 'function');
  assert.ok(SUB.suction && SUB.curling, 'sub ids registered on the real SUB registry');
  assert.equal(SUB.bomb.id, 'bomb', 'the generic bomb is preserved');
  // a single authoritative projectile list, owned by the native Projectiles
  const projectiles = makeScene(api);
  assert.ok(Array.isArray(projectiles.bombs));
  assert.equal(typeof Projectiles.prototype._updateBombs, 'function');
  // kit-subs adds no second list or second pass
  assert.ok(!('s3Bombs' in projectiles));
});

test('per-weapon selection picks the equipped kit, and the generic bomb stays reachable', async () => {
  const api = await production();
  ground(api);
  const { SUB } = api;
  assert.equal(kitSubFor({ sub: 'suction' }, SUB).id, 'suction');
  assert.equal(kitSubFor({ sub: 'curling' }, SUB).id, 'curling');
  assert.equal(kitSubFor({ sub: 'bomb' }, SUB).id, 'bomb');
  assert.equal(kitSubFor({ sub: 'unknown' }, SUB).id, 'bomb', 'unknown ids fall back to the generic bomb');
});

test('registry registration is additive and never overwrites the native bomb', async () => {
  const api = await production();
  const existing = api.SUB.bomb;
  const before = { inkCost: existing.inkCost, throwSpeed: existing.throwSpeed, fuse: existing.fuse };
  registerKitSubs(api.SUB, {});
  assert.equal(api.SUB.bomb, existing, 'identity preserved');
  assert.deepEqual({ inkCost: api.SUB.bomb.inkCost, throwSpeed: api.SUB.bomb.throwSpeed, fuse: api.SUB.bomb.fuse }, before);
});

// ---- actual composed release + native _updateBombs ---------------------------

async function throwReal(api, weaponSub, hold, lateral = 0) {
  const projectiles = makeScene(api);
  const actor = {
    team: 0, remote: false, isLocal: true, alive: true, ink: 100,
    pos: new api.THREE.Vector3(0, 0, 0), vel: new api.THREE.Vector3(lateral, 0, 0),
    aimYaw: 0, aimPitch: 0.2, grounded: true, color: api.G.teamColors[0],
    weapon: { sub: weaponSub, kind: 'shooter' },
    weaponRunner: null,
    addTurf() { this.turf = (this.turf || 0) + 1; }, _nearCamera: () => true,
  };
  // Accumulate the hold the way a real held sub button does, then resolve.
  const runner = { a: actor, s3SubHold: 0 };
  for (let i = 0; i < Math.round(hold * 60); i++) kitSubRelease(api.SUB, runner, 1 / 60, { sub: true });
  runner.s3SubHold = hold;
  runner.s3Release = kitSubRelease(api.SUB, runner, 0, { subReleased: true });
  actor.weaponRunner = runner;
  api.G.actors = [actor];
  projectiles.throwBomb(actor, hold);
  return { projectiles, actor, bomb: projectiles.bombs[projectiles.bombs.length - 1] };
}

test('a real suction bomb is thrown with the selected spec and flies under native gravity', async () => {
  const api = await production();
  ground(api);
  const { projectiles, bomb } = await throwReal(api, 'suction', 0);
  assert.ok(bomb, 'the native throwBomb produced a real record');
  assert.equal(bomb.s3Sub.id, 'suction');
  assert.equal(bomb.s3Resolved.spec.id, 'suction');
  assert.equal(bomb.kind, 'bomb', 'it is a real native bomb record');
  assert.ok(bomb.vel.length() > 0, 'the native throwVelocity set a real velocity');
  assert.equal(bomb.fuse, -1, 'not armed while in flight');
  // free flight, no contact: the native loop integrates under the per-bomb gravity
  api.G.physics.segment = (a, b, out) => { out.hit = false; return out; };
  const apex = Math.max(2, bomb.vel.y / 57.6) + 0.5;
  tick(api, projectiles, apex);
  assert.ok(bomb.pos.y < 2, 'gravity brought the real bomb back down after its apex');
  assert.equal(bomb.fuse, -1, 'still in flight, not armed');
});

test('a real suction bomb sticks to a wall, then detonates on its own counted fuse', async () => {
  const api = await production();
  // record-mode paint: the native blast and fuse/removal path still run for real;
  // only the GPU density write is stubbed (see ground()).
  ground(api, 'record');
  const { projectiles, bomb } = await throwReal(api, 'suction', 0);
  // drive it into a wall by teleporting the segment query target
  const physics = api.G.physics;
  physics.segment = (a, b, out) => { out.hit = true; out.point = { x: 3, y: b.y, z: 0 }; out.normal = { x: 1, y: 0, z: 0 }; return out; };
  let b = tick(api, projectiles, 1 / 60);
  assert.equal(b.s3Mode, 'stuck', 'suction adheres to a vertical surface');
  assert.equal(b.s3StuckOn, 'wall');
  assert.deepEqual([b.vel.x, b.vel.y, b.vel.z], [0, 0, 0], 'velocity is zeroed on contact');
  assert.ok(b.fuse > 0 && b.fuse <= SUCTION.fuseFallback, 'a finite fuse is armed');
  // the native loop owns the countdown: it must reach zero and detonate
  const explosions = [];
  const nativeExplode = projectiles._explodeBomb.bind(projectiles);
  projectiles._explodeBomb = (bb) => { explosions.push(bb.s3Sub?.id); return nativeExplode(bb); };
  for (let i = 0; i < 240 && projectiles.bombs.length; i++) { api.G.time += 1 / 60; projectiles._updateBombs(1 / 60); }
  assert.ok(explosions.includes('suction'), 'the native blast ran for the stuck suction bomb');
  assert.equal(projectiles.bombs.length, 0, 'the native removal path cleared the list');
});

test('a real suction bomb adheres to a ceiling as well', async () => {
  const api = await production();
  ground(api);
  const { projectiles } = await throwReal(api, 'suction', 0);
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: b.x, y: 3, z: b.z }; out.normal = { x: 0, y: -1, z: 0 }; return out; };
  const b = tick(api, projectiles, 1 / 60);
  assert.equal(b.s3Mode, 'stuck');
  assert.equal(b.s3StuckOn, 'ceiling');
});

test('a real curling bomb rolls, reflects on a wall after landing, and bursts', async () => {
  const api = await production();
  ground(api, 'record');
  const { projectiles, bomb } = await throwReal(api, 'curling', 1, 8);
  assert.equal(bomb.s3Sub.id, 'curling');
  assert.equal(bomb.s3Charge, 1, 'full charge carried onto the real record');
  // land first: floor normal
  let mode = null;
  // The rolling bomb probes its floor every step (kitBombStep). This test stubs
  // the swept world as a y=0 floor, so the clearance probe sees the same floor.
  const raycast = api.G.physics.raycast.bind(api.G.physics);
  api.G.physics.raycast = (o, d, len, out) => {
    if (d.y < 0 && o.y >= 0 && o.y + d.y * len <= 0) { out.hit = true; out.point.set(o.x, 0, o.z); out.normal.set(0, 1, 0); out.dist = o.y; return out; }
    return raycast(o, d, len, out);
  };
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: b.x, y: 0, z: b.z }; out.normal = { x: 0, y: 1, z: 0 }; return out; };
  let cur = tick(api, projectiles, 1 / 60);
  assert.equal(cur.s3Mode, 'rolling', 'floor contact starts the roll');
  assert.ok(cur.fuse > 0, 'the burst window is armed');
  // now a wall must still reflect it (the earlier draft disabled this)
  const vx0 = cur.vel.x;
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: 1, y: b.y, z: b.z }; out.normal = { x: b.x > a.x ? -1 : 1, y: 0, z: 0 }; return out; };
  cur = tick(api, projectiles, 1 / 60);
  assert.equal(cur.s3Bounces, 1, 'a rolling bomb still reflects on a wall');
  assert.ok(cur.s3Mode === 'rolling', 'it stays rolling, not disabled');
  assert.ok(cur.vel.x !== vx0, 'velocity actually changed on reflection');
  // ContactJumpPanel.MaxBoundNum belongs to jump panels, not normal walls.
  // A narrow corridor may reflect more than three times without stopping.
  for (let i = 0; i < 5; i++) tick(api, projectiles, 1 / 60);
  assert.equal(cur.s3Bounces, 6, 'ordinary walls do not consume the jump-panel bound count');
  assert.ok(Math.abs(cur.vel.x) > 0, 'the bomb keeps rolling after more than three wall reflections');
});

test('the real native PaintSystem accepts the rolling trail centre', async () => {
  const api = await production();
  // record mode drives the loop; the native probe below is separate and real.
  ground(api, 'record');
  const { projectiles, bomb } = await throwReal(api, 'curling', 1, 8);
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: b.x, y: 0, z: b.z }; out.normal = { x: 0, y: 1, z: 0 }; return out; };
  const cur = tick(api, projectiles, 1 / 60);
  assert.equal(cur.s3Mode, 'rolling');
  assert.ok(cur.s3TrailPoint instanceof api.THREE.Vector3, 'trail centre is a real THREE.Vector3');
  const before = cur.s3TrailPoint;
  // Genuine native probe: run the REAL PaintSystem.prototype.splat on that exact
  // vector, outside the level AABB. Native code reads centre.x/y/z and returns 0
  // without reaching the GPU-atlas density internals a plain object could not pass.
  class CpuPaint extends api.PaintSystem {_initGPU(){}}
  const nativePaint = new CpuPaint(null,api.G.level,{atlasSize:256});
  nativePaint.level = api.G.level; nativePaint._qb = []; nativePaint.growing = []; nativePaint.atlas = { size: 256 };
  nativePaint.grid = new Int32Array(1024 * 1024);
  const probe = cur.s3TrailPoint;
  probe.set(9999, 9999, 9999);
  assert.equal(api.PaintSystem.prototype.splat.call(nativePaint, probe, 1.29, 0, { seed: 2 }), 0,
    'the native splat consumes the real vector cleanly');
  assert.equal(cur.s3TrailPoint, before, 'the trail point is reused, not reallocated per frame');
});

test('Curling trail projects to a surface only within the source PaintCheckHeight', async () => {
  const api=await production();ground(api,'record');
  const {projectiles,bomb}=await throwReal(api,'curling',1,8);bomb.s3Mode='rolling';
  bomb.pos.set(2,1.5,3);
  let reach=-1,stamps=0,point=null;
  api.G.physics.raycast=(origin,down,maxDistance,out)=>{
    reach=maxDistance;assert.equal(down.y,-1);
    out.hit=true;out.point.set(origin.x,0,origin.z);out.normal.set(0,1,0);return out;
  };
  const paint={splat(p){stamps++;point=p.clone();return 1;}};
  assert.equal(kitBombTrail(api.SUB,bomb,paint,projectiles,api.G),1);
  assert.equal(reach,2,'MoveParam.PaintCheckHeight is the downward surface-search limit');
  near(point.x,2,'trail keeps the contacted X');near(point.y,.1,'trail uses the contact point plus its bias');near(point.z,3,'trail keeps the contacted Z');
  api.G.physics.raycast=(_origin,_down,maxDistance,out)=>{reach=maxDistance;out.hit=false;return out;};
  assert.equal(kitBombTrail(api.SUB,bomb,paint,projectiles,api.G),0,'no surface within the source range means no trail stamp');
  assert.equal(stamps,1);
});

test('a ghost bomb gets no kit authority', async () => {
  const api = await production();
  ground(api);
  const projectiles = makeScene(api);
  const actor = {
    team: 1, remote: true, isLocal: false, alive: true, ink: 100,
    pos: new api.THREE.Vector3(0, 0, 0), vel: new api.THREE.Vector3(), aimYaw: 0, aimPitch: 0,
    grounded: true, color: api.G.teamColors[1], weapon: { sub: 'curling', kind: 'shooter' },
    weaponRunner: {}, addTurf() {}, _nearCamera: () => false,
  };
  projectiles.throwBomb(actor, 1);
  const ghost = projectiles.bombs[projectiles.bombs.length - 1];
  assert.ok(ghost, 'the native ghost bomb exists');
  assert.equal(ghost.s3Resolved, undefined, 'a remote actor receives no resolved kit spec');
  assert.equal(ghost.s3Sub, undefined, 'no kit identity on a ghost');
});

// ---- review regressions: native release, gravity, stuck, floor --------------

// Drives the REAL native WeaponRunner.update release path so the ink check and
// subtraction are the engine's own, not a re-implementation.
function releaseWith(api, weaponSub, ink, hold = 0) {
  const actor = {
    team: 0, remote: false, isLocal: true, alive: true, ink, grounded: true,
    pos: new api.THREE.Vector3(0, 0, 0), vel: new api.THREE.Vector3(),
    aimYaw: 0, aimPitch: 0.2, lastFire: 99, fireFacing: 0,
    weapon: { sub: weaponSub, kind: 'shooter' },
    weaponRunner: Object.assign(Object.create(api.WeaponRunner.prototype), { a: null }),
    character: { trigger() {}, setVisible() {}, setHurt() {}, setWeapon() {} },
    addTurf() {}, _nearCamera: () => false,
  };
  const runner = actor.weaponRunner;
  runner.a = actor;
  runner.reset();
  runner.s3SubHold = hold;
  const projectiles = makeScene(api);
  api.G.projectiles = projectiles;
  api.G.actors = [actor];
  return { actor, runner, projectiles };
}

test('native release charges suction ink 70 and rejects a 69 tank', async () => {
  const api = await production();
  ground(api, 'record');
  const release = kitSubRelease(api.SUB, { a: { weapon: { sub: 'suction' } } }, 0, { sub: true });
  assert.equal(release.inkCost, 70, 'the calibrated fallback is resolved before the native check');
  assert.equal(release.__inkCostStatus, 'calibrated', 'and is labelled calibrated, not extracted');

  // the real native update: sufficient ink releases and is charged exactly once
  const ok = releaseWith(api, 'suction', 100);
  const before = ok.actor.ink;
  for(let i=0;i<6;i++)ok.runner.update(1 / 60, { fire: false, firePressed: false, sub: true, subReleased: false });
  ok.runner.update(1 / 60, { fire: false, firePressed: false, sub: false, subReleased: true });
  assert.equal(ok.projectiles.bombs.length, 0, '#1037 release tick is the 1F use-startup');
  ok.runner.update(1 / 60, { fire: false, firePressed: false, sub: false, subReleased: false });
  assert.equal(ok.projectiles.bombs.length, 1, 'a real native release created the bomb on the +1F use boundary');
  assert.equal(before - ok.actor.ink, 70, 'ink charged exactly the resolved cost');

  // one point short: the native ink check must refuse and create nothing
  const short = releaseWith(api, 'suction', 69);
  for(let i=0;i<6;i++)short.runner.update(1 / 60, { fire: false, firePressed: false, sub: true, subReleased: false });
  short.runner.update(1 / 60, { fire: false, firePressed: false, sub: false, subReleased: true });
  short.runner.update(1 / 60, { fire: false, firePressed: false, sub: false, subReleased: false });
  assert.equal(short.projectiles.bombs.length, 0, 'a 69 tank cannot afford the release even after the +1F use boundary');
  assert.equal(short.actor.ink, 69, 'a refused release costs nothing');
});

test('gravity gives storm the bomb-family flight and uses spec flight/ground values', async () => {
  const api = await production();
  ground(api, 'record');
  assert.equal(NATIVE_STORM_GRAVITY, 24, 'native constant retained only for reference');
  assert.equal(kitBombGravity(api.SUB, { kind: 'storm' }), 0.016 * 3600, 'storm canister uses the bomb-family FlyGravity');
  assert.equal(kitBombGravity(api.SUB, { kind: 'bomb', s3Mode: 'flight' }), api.SUB.bomb.gravity,
    'an untagged generic bomb keeps the configured bomb gravity');

  const { bomb } = await throwReal(api, 'curling', 1, 8);
  assert.equal(kitBombGravity(api.SUB, bomb), CURLING.flyGravity, 'curling flight uses FlyGravity 0.016*3600');
  assert.equal(kitBombGravity(api.SUB, bomb), 57.6);
  bomb.s3Mode = 'rolling';
  assert.equal(kitBombGravity(api.SUB, bomb), CURLING.groundGravity, 'curling rolling uses GroundGravity');
  near(kitBombGravity(api.SUB, bomb), 5.76, 'ground gravity');
});

test('a stuck bomb stays fixed on later frames with no physics hit', async () => {
  const api = await production();
  ground(api, 'record');
  const { projectiles, bomb } = await throwReal(api, 'suction', 0);
  let mode = 'wall';
  api.G.physics.segment = (a, b, out) => {
    if (mode === 'wall') { out.hit = true; out.point = { x: 3, y: b.y, z: 0 }; out.normal = { x: 1, y: 0, z: 0 }; }
    else out.hit = false;                    // no further contact
    return out;
  };
  tick(api, projectiles, 1 / 60);
  assert.equal(bomb.s3Mode, 'stuck');
  const stuckAt = { x: bomb.pos.x, y: bomb.pos.y, z: bomb.pos.z };
  const fuseAtStick = bomb.fuse;
  mode = 'none';
  tick(api, projectiles, 5 / 60);               // five frames, zero further contacts
  assert.equal(bomb.s3Mode, 'stuck', 'it stays stuck');
  assert.deepEqual({ x: bomb.pos.x, y: bomb.pos.y, z: bomb.pos.z }, stuckAt,
    'a stuck bomb does not drift when no new physics hit arrives');
  assert.ok(bomb.fuse < fuseAtStick, 'the single native fuse countdown still advances');
  assert.ok(bomb.fuse > 0, 'and has not been re-armed');
});

test('curling rolling is clamped to the floor surface, not sunk into it', async () => {
  const api = await production();
  ground(api, 'record');
  const { projectiles, bomb } = await throwReal(api, 'curling', 1, 8);
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: b.x, y: 0.25, z: b.z }; out.normal = { x: 0, y: 1, z: 0 }; return out; };
  tick(api, projectiles, 1 / 60);
  assert.equal(bomb.s3Mode, 'rolling');
  near(bomb.pos.y, 0.25 + 0.21, 4, 'rolling rests on the contact point plus the contact bias');
  // it must not sink below the surface on subsequent frames either
  tick(api, projectiles, 5 / 60);
  assert.ok(bomb.pos.y >= 0.25, 'the bomb never penetrates the floor');
});

test('the per-bomb spec is attached before recBomb records identity', async () => {
  const api = await production();
  ground(api, 'record');
  const seen = [];
  api.G.netm = { recBomb: (b) => seen.push({ kind: b.kind, sub: b.s3Sub?.id ?? null }), mute: 0 };
  const projectiles = makeScene(api);
  const actor = {
    team: 0, remote: false, isLocal: false, alive: true, ink: 100, grounded: true,
    pos: new api.THREE.Vector3(0, 0, 0), vel: new api.THREE.Vector3(), aimYaw: 0, aimPitch: 0.2,
    weapon: { sub: 'suction', kind: 'shooter' }, weaponRunner: { s3SubHold: 0, s3Release: kitSubRelease(api.SUB, { a: { weapon: { sub: 'suction' } } }, 0, {}) },
    color: api.G.teamColors[0], addTurf() {}, _nearCamera: () => false,
  };
  api.G.actors = [actor];
  projectiles.throwBomb(actor);
  assert.equal(seen.length, 1, 'recBomb ran once');
  assert.equal(seen[0].sub, 'suction', 'the record already carried its kit identity when recBomb snapshotted it');
});

test('rolling Curling contact deals the pinned 20 HP once per calibrated contact interval', async () => {
  const api=await production();ground(api,'record');
  const { projectiles, actor, bomb }=await throwReal(api,'curling',0);
  const target={team:1,alive:true,form:'kid',pos:new api.THREE.Vector3(.1,0,0),smoothY:0};
  const distant={...target,pos:new api.THREE.Vector3(1.1,0,0)};
  api.G.actors=[actor,target,distant];api.G.physics.los=()=>true;
  api.G.physics.segment=(_a,_b,hit)=>{hit.hit=true;hit.point=new api.THREE.Vector3(0,0,0);hit.normal=new api.THREE.Vector3(0,1,0);return hit;};
  bomb.pos.set(0,.21,0);bomb.vel.set(0,0,0);
  const hits=[];projectiles.applyHit=(_a,e,damage,cause)=>hits.push({e,damage,cause});
  projectiles._updateBombs(1/60);assert.equal(hits.length,1);assert.equal(hits[0].e,target);
  assert.equal(hits[0].damage,20);assert.equal(hits[0].cause,'curling');
  for(let i=0;i<39;i++)projectiles._updateBombs(1/60);
  assert.equal(hits.length,1,'continuous contact cannot spend damage every frame');
  projectiles._updateBombs(1/60);assert.equal(hits.length,1,'the pinned 0.6667 interval is not rounded down');
  projectiles._updateBombs(1/60);assert.equal(hits.length,2);assert.equal(hits[1].damage,20);
  api.G.physics.los=()=>false;projectiles._updateBombs(1);assert.equal(hits.length,2,'contact through cover is rejected');
});

// ---- the real native packet: recBomb -> _rec -> JSON -> _play -> ghostBomb ----
// These do not re-implement a packer. They drive the ACTUAL NetMatch.prototype
// recBomb and _play against the ACTUAL adapted netmatch module, through a real
// JSON round trip (which is what the transport does), into the ACTUAL native
// Projectiles.ghostBomb.

function makeNet(api) {
  const session = { myId: 'me', isHost: true, hostId: 'me', _members: new Set(['me', 'peer']), tr: { broadcast() {}, sendTo() {} } };
  const nm = new api.NetMatch(session, { map: 'test' });
  api.G.netm = nm;
  return nm;
}

function remoteActor(api, team = 1, sub = 'curling') {
  return {
    nid: 7, owner: 'peer', team, remote: true, isLocal: false, alive: true, ink: 100,
    pos: new api.THREE.Vector3(0, 0, 0), vel: new api.THREE.Vector3(),
    aimYaw: 0, aimPitch: 0, grounded: true, color: api.G.teamColors[team],
    weapon: { sub, kind: 'shooter' }, weaponRunner: { s3SubHold: 0.5, s3Sub: null },
    stats: { turf: 0, splats: 0, deaths: 0, specials: 0 },
    addTurf(a) { this.turf = (this.turf || 0) + a; }, _nearCamera: () => false,
  };
}

// Records a real release on a real NetMatch and returns the events exactly as the
// wire would carry them.
function recordBomb(api, nm, weaponSub, hold) {
  nm.out.length = 0;                        // only this release's events
  const { actor, runner, projectiles } = releaseWith(api, weaponSub, 100);
  actor.nid = 3;
  nm.byNid.set(3, actor);
  api.G.local = actor;
  api.G.actors = [actor];
  for (let i = 0; i < Math.max(6, Math.round(hold * 60)); i++) runner.update(1 / 60, { fire: false, firePressed: false, sub: true, subReleased: false });
  runner.update(1 / 60, { fire: false, firePressed: false, sub: false, subReleased: true });
  assert.equal(projectiles.bombs.length, 0, '#1037 does not record a bomb on the physical release tick');
  runner.update(1 / 60, { fire: false, firePressed: false, sub: false, subReleased: false });
  assert.equal(projectiles.bombs.length, 1, 'the +1F use boundary produced exactly one bomb to record');
  const events = nm.out.filter(e => e[1] === 'b');
  assert.equal(events.length, 1, 'the native recBomb recorded one b event');
  // The owner's own bomb has done its job: leaving it in the list would put a second,
  // authoritative bomb into every assertion below, and its recorded event would sit in
  // `nm.out` as if the replay had produced it. Only the copied packets leave here.
  projectiles.bombs.length = 0;
  const wire = JSON.parse(JSON.stringify(events));
  nm.out.length = 0;
  return wire;
}

// Feeds recorded events through the real playback entry point.
function playEvents(api, nm, events, actor) {
  // One actor keeps one wire identity on both peers. Replace the recorded local
  // actor with its proxy; leaving it mapped would test the wrong owner/team.
  if (events.length) actor.nid = events[0][2];
  nm.byNid.set(actor.nid, actor);
  const peer = nm._peer('peer');
  peer.init = true;
  peer.tr = Infinity;
  for (const e of events) {if((e.length===15||e.length===16)&&Number.isSafeInteger(e.at(-2))&&Number.isSafeInteger(e.at(-1))){e._netTick=e.at(-2);e._netSeq=e.at(-1);}peer.events.push(e);}peer.sim=events[0]?._netTick??0;peer.lastTs=events[0]?.[0]??0;
  nm._playEvents();
}

test('the native recBomb packet carries the sub id and the held charge', async () => {
  const api = await production();
  ground(api, 'record');
  const nm = makeNet(api);
  const suction = recordBomb(api, nm, 'suction', 0);
  assert.equal(suction[0][11], 'suction', 'the recorded event names the sub');
  assert.equal(suction[0][12], 0, 'a non-chargeable sub records no charge');
  const curling = recordBomb(api, nm, 'curling', 1);
  assert.equal(curling[0][11], 'curling');
  near(curling[0][12], 1, 'a full hold crosses the wire');
  const tap = recordBomb(api, nm, 'curling', 0.2);
  assert.ok(tap[0][12] > 0 && tap[0][12] < 1, 'a partial hold crosses the wire as a fraction');
  // Typed kit birth metadata follows the unchanged native/kit fields; the
  // simulation tick and sequence remain the final two fields after JSON.
  for (const [event] of [suction, curling, tap]) {
    assert.equal(event.length, 16);
    assert.equal(event[2], 3, 'nid is still index 2');
    assert.deepEqual(event[13], ['inkwave-kit-birth-v1', '', 0]);
    assert.equal(event.at(-2), Math.round((api.G.time || 0) * 60));
    assert.ok(Number.isSafeInteger(event.at(-1)) && event.at(-1) > 0);
  }
  assert.ok(suction[0].at(-1) < curling[0].at(-1));
  assert.ok(curling[0].at(-1) < tap[0].at(-1), 'metadata does not reset sender sequence');
  const generic = recordBomb(api, nm, 'bomb', 0)[0];
  assert.equal(generic.length, 15, 'untagged generic birth keeps its exact prior wire length');
  assert.equal(generic[11], ''); assert.equal(generic[12], 0);
  assert.equal(generic[13], Math.round((api.G.time || 0) * 60));
  assert.ok(generic[14] > tap[0].at(-1), 'legacy-shaped events share the same sender sequence');
});

test('untagged 15-field kit birth retains charge, footer and ghost playback', async () => {
  const api = await production(); ground(api, 'record'); const nm = makeNet(api);
  const [event] = recordBomb(api, nm, 'curling', 0.2);
  const legacy = [...event.slice(0, 13), ...event.slice(-2)];
  assert.equal(legacy.length, 15);
  assert.deepEqual(legacy.slice(0, 13), event.slice(0, 13));
  assert.deepEqual(legacy.slice(-2), event.slice(-2));
  playEvents(api, nm, [legacy], remoteActor(api));
  const ghost = api.G.projectiles.bombs.at(-1);
  assert.ok(ghost?.ghost); assert.equal(ghost.s3GhostResolved.spec.id, 'curling');
  near(ghost.s3Charge, legacy[12], 'legacy kit charge is preserved');
  assert.equal(ghost.s3PaintBirth, undefined, 'legacy birth gains no typed core-paint authority');
});

test('a native old-format packet with no appended fields replays as a generic ghost', async () => {
  const api = await production();
  ground(api, 'record');
  const nm = makeNet(api);
  const actor = remoteActor(api);
  // Exactly what a pre-patch client sends: the native ten fields and nothing else.
  const legacy = [0, 'b', actor.nid, 'bomb', 0, 1, 0, 0, 0, 0];
  playEvents(api, nm, [legacy], actor);
  const ghost = api.G.projectiles.bombs[api.G.projectiles.bombs.length - 1];
  assert.ok(ghost, 'the legacy packet still produced the native ghost bomb');
  assert.equal(ghost.ghost, true);
  assert.equal(ghost.s3GhostResolved, undefined, 'no kit spec is invented from an old packet');
  assert.equal(kitBombGravity(api.SUB, ghost), api.SUB.bomb.gravity, 'and it keeps the native gravity');
});

test('the real _play hands a curling ghost its identity, charge and rolling behaviour', async () => {
  const api = await production();
  ground(api, 'record');
  const nm = makeNet(api);
  const events = recordBomb(api, nm, 'curling', 1);
  const actor = remoteActor(api);
  playEvents(api, nm, events, actor);
  const ghost = api.G.projectiles.bombs[api.G.projectiles.bombs.length - 1];
  assert.ok(ghost, 'the native ghostBomb created a record');
  assert.equal(ghost.ghost, true, 'it is a ghost');
  assert.equal(ghost.s3GhostResolved.spec.id, 'curling', 'the sub identity survived the packet');
  near(ghost.s3Charge, 1, 'and the held charge');
  assert.equal(ghost.s3Resolved, undefined, 'but it holds no authority');
  assert.equal(ghost.s3Sub, undefined, 'and no authoritative kit identity');

  // Presentation follows the sub: it arcs on FlyGravity, lands on GroundGravity and
  // uses the owner-resolved full-charge lifetime (90F here) from release. The flight
  // is driven from a height the water guard cannot end early, so every phase is run.
  api.G.physics.segment = (a, b, out) => { out.hit = false; return out; };
  const g0 = kitBombGravity(api.SUB, ghost);
  assert.equal(g0, CURLING.flyGravity, 'a ghost in flight uses the kit FlyGravity');
  ghost.pos.set(0, 40, 0); ghost.vel.set(6, 0, 0);
  const y0 = ghost.pos.y;
  tick(api, api.G.projectiles, 0.5);
  assert.ok(ghost.pos.y < y0, 'the ghost falls under the kit gravity, not the native 57.6 guess');
  assert.equal(ghost.s3Mode, 'flight', 'and is still in free flight');
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: b.x, y: 0, z: b.z }; out.normal = { x: 0, y: 1, z: 0 }; return out; };
  ghost.pos.set(0, 0.05, 0);
  tick(api, api.G.projectiles, 1 / 60);
  assert.equal(ghost.s3Mode, 'rolling', 'a remote Curling Bomb rolls instead of bouncing');
  assert.equal(kitBombGravity(api.SUB, ghost), CURLING.groundGravity, 'and rolls on GroundGravity');
  assert.ok(ghost.fuse > 0 && ghost.fuse < ghost.s3GhostResolved.fuse, 'the release-started fuse consumed the airborne interval');
  near(kitBombFuseTotal(api.SUB, ghost), 90 / 60, 'and its beep curve uses the full-charge 90F window');
});

test('a remote Suction Bomb sticks where the owner stuck it', async () => {
  const api = await production();
  ground(api, 'record');
  const nm = makeNet(api);
  const events = recordBomb(api, nm, 'suction', 0);
  const actor = remoteActor(api, 1, 'suction');
  playEvents(api, nm, events, actor);
  const ghost = api.G.projectiles.bombs[api.G.projectiles.bombs.length - 1];
  assert.equal(ghost.s3GhostResolved.spec.id, 'suction');
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: 1, y: b.y, z: 0 }; out.normal = { x: 1, y: 0, z: 0 }; return out; };
  tick(api, api.G.projectiles, 1 / 60);
  assert.equal(ghost.s3Mode, 'stuck', 'the ghost adheres to the wall instead of bouncing off it');
  assert.deepEqual([ghost.vel.x, ghost.vel.y, ghost.vel.z], [0, 0, 0]);
  assert.equal(kitBombGravity(api.SUB, ghost), 0, 'a stuck ghost does not drift');
  assert.ok(ghost.fuse > 0, 'and it is armed on the sub fuse');
});

test('a ghost carries no paint, damage, turf or record authority', async () => {
  const api = await production();
  // NATIVE paint mode here, not the record stub. The mute guard that keeps a ghost
  // from painting lives inside the real PaintSystem.splat, so a stub that replaces
  // that method would be asserting against a fake of the thing under test. The real
  // method returns before any atlas work when muted, which is the property to prove.
  ground(api);
  const paintCalls = [];
  const realSplat = api.PaintSystem.prototype.splat;
  api.G.paint.splat = function (centre, radius, team, opts) {
    paintCalls.push({ radius, mute: api.G.netm.mute });
    return realSplat.call(this, centre, radius, team, opts);
  };
  const nm = makeNet(api);
  const events = recordBomb(api, nm, 'curling', 1);
  const actor = remoteActor(api);
  playEvents(api, nm, events, actor);
  const ghost = api.G.projectiles.bombs[api.G.projectiles.bombs.length - 1];
  const splatsBefore = paintCalls.length;

  // Authority selectors all fall back to the native values for a ghost.
  assert.equal(kitBombRadius(api.SUB, ghost, 7), 7, 'damage radius is the native one');
  assert.equal(kitBombPaintRadius(api.SUB, ghost, 5), 5, 'paint radius is the native one');
  assert.deepEqual(kitBombDamageBands(api.SUB, ghost, 'native'), 'native');
  assert.equal(kitBombDamageMax(api.SUB, ghost, 180), 180);
  assert.equal(kitBombDamageMin(api.SUB, ghost, 30), 30);
  // Presentation is the one place the kit is allowed to show through.
  assert.equal(kitBombFxRadius(api.SUB, ghost, 7), CURLING.maxCharge.radius, 'the visual burst is the kit size');

  // Rolling: the trail must not paint or credit turf.
  api.G.physics.segment = (a, b, out) => { out.hit = true; out.point = { x: b.x, y: 0, z: b.z }; out.normal = { x: 0, y: 1, z: 0 }; return out; };
  tick(api, api.G.projectiles, 1 / 60);
  assert.equal(kitBombTrail(api.SUB, ghost, api.G.paint, api.G.projectiles), 0, 'a ghost paints no trail');
  assert.equal(paintCalls.length, splatsBefore, 'nothing reached the PaintSystem');
  assert.equal(actor.turf, undefined, 'and no turf was credited');

  // The explosion runs natively, muted, and still hurts nobody. The mute guard is
  // raised and lowered inside one `_updateBombs` call, so it is sampled from inside
  // the real blast rather than after the frame. `applyHit` is NOT stubbed: its own
  // routing (`shouldApplyHit` -> 'drop' for a remote attacker) is part of what has to
  // hold, so the observation is made below it, on the victim's own damage.
  const hurt = [];
  api.G.actors = [{ ...actor, remote: true, team: 1 }, { team: 0, alive: true, pos: ghost.pos.clone(),
    damage(dmg, from, cause) { hurt.push({ dmg, from, cause }); return false; } }];
  api.G.physics.los = () => true;
  const muteSeen = [];
  const explode = api.G.projectiles._explodeBomb.bind(api.G.projectiles);
  api.G.projectiles._explodeBomb = (b) => { muteSeen.push(nm.mute); return explode(b); };
  for (let i = 0; i < 400 && api.G.projectiles.bombs.length; i++) tick(api,api.G.projectiles,1/60);
  assert.equal(api.G.projectiles.bombs.length, 0, 'the ghost detonated and left the native list');
  assert.equal(muteSeen.length, 1, 'the native blast ran once');
  assert.ok(muteSeen[0] > 0, 'the native ghost mute guard was raised during the blast');
  assert.equal(hurt.length, 0, 'a replayed bomb never damages anybody');
  // The intrinsic ghost guard now excludes paint before reaching PaintSystem,
  // including after transport disposal. The surrounding native mute scope still
  // protects event replay and is restored by the native update loop.
  const blastCalls = paintCalls.slice(splatsBefore);
  assert.equal(blastCalls.length, 0, 'ghost ownership intrinsically excludes native painting');
  assert.ok(blastCalls.every(c => c.mute > 0), 'and every one of those calls was muted');
  assert.equal(nm.out.filter(e => e[1] === 'b').length, 0, 'and no bomb was recorded back out');
  assert.ok(nm.out.filter(e => e[1] === 's').length === 0, 'and no paint was recorded back out');
});

test('replaying a ghost never records a bomb back onto the wire', async () => {
  const api = await production();
  ground(api, 'record');
  const nm = makeNet(api);
  const events = recordBomb(api, nm, 'curling', 1);
  nm.out.length = 0;
  // The remote flag is the only thing that used to stop the native throwBomb from
  // calling recBomb during a ghost replay. Adopted actors lose it.
  const actor = remoteActor(api);
  actor.remote = false;
  playEvents(api, nm, events, actor);
  assert.equal(nm.out.filter(e => e[1] === 'b').length, 0, 'no b event was recorded while replaying one');
  // The refusal is the spawn window itself, not a one-shot flag: proven here rather
  // than inferred from the replay above, where the window has already closed.
  let inside = null;
  withGhostBombSpawn(() => { inside = ghostBombSpawning(); });
  assert.equal(inside, true, 'the window opens around the throw and closes after it');
  assert.equal(ghostBombSpawning(), false, 'and it is released again afterwards');
});

test('the spawn guard refuses an authoritative attach inside the ghost window', async () => {
  const api = await production();
  ground(api, 'record');
  const nm = makeNet(api);
  const events = recordBomb(api, nm, 'suction', 0);
  const actor = remoteActor(api, 1, 'suction');
  actor.remote = false;                    // an adopted peer: the native guard is open
  playEvents(api, nm, events, actor);
  const ghost = api.G.projectiles.bombs[api.G.projectiles.bombs.length - 1];
  assert.equal(ghost,undefined,'transport correctly refuses a newly local adopted actor');
  api.G.projectiles.ghostBomb(actor,...events[0].slice(3,13));
  const guarded=api.G.projectiles.bombs.at(-1);assert.ok(guarded,'direct native ghost spawn still exercises its intrinsic scope');
  assert.equal(guarded.s3Resolved, undefined, 'the attach hook refused it inside the spawn window');
  assert.equal(guarded.s3Sub, undefined);
  assert.equal(guarded.s3GhostResolved.spec.id, 'suction', 'so only the presentation spec was attached');
  // The remote actor's own held charge is not ours to consume.
  assert.equal(actor.weaponRunner.s3SubHold, 0.5, "a ghost replay does not clear another owner's hold");
});

test('packets are validated at the boundary and never reach the registry', async () => {
  const api = await production();
  // A hand-built record standing in for whatever a peer might send.
  const probe = (id, charge) => kitBombPacket({
    kind: 'bomb', owner: { nid: 1, remote: false }, pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 },
    s3Sub: id === undefined ? undefined : { id }, s3Charge: charge,
  });
  assert.deepEqual(probe('suction'), ['suction', 0], 'a known id passes');
  assert.deepEqual(probe('curling'), ['curling', 0]);
  assert.deepEqual(probe('bomb'), ['', 0], 'the generic sub carries no kit identity');
  assert.deepEqual(probe('__proto__'), ['', 0], 'a prototype key is not a sub');
  assert.deepEqual(probe('constructor'), ['', 0]);
  assert.deepEqual(probe('suctionX'), ['', 0], 'a near-miss id is rejected');
  assert.deepEqual(probe('s'.repeat(64)), ['', 0], 'an over-long id is rejected');
  assert.deepEqual(probe(undefined), ['', 0], 'no id is rejected');
  assert.deepEqual(probe(7), ['', 0], 'a non-string id is rejected');
  assert.deepEqual(probe('curling', 5), ['curling', 1], 'the charge is clamped, not trusted');
  assert.deepEqual(probe('curling', -3), ['curling', 0]);
  assert.deepEqual(probe('curling', NaN), ['curling', 0]);
  assert.deepEqual(probe('curling', '1'), ['curling', 0], 'a stringly-typed charge is rejected');

  // And the replay side validates again, independently of the recorder.
  const make = () => ({ kind: 'bomb', ghost: true });
  assert.equal(kitGhostBombAttach(api.SUB, null, make(), '__proto__', 1), null);
  assert.equal(kitGhostBombAttach(api.SUB, null, make(), 'nope', 1), null);
  assert.equal(kitGhostBombAttach(api.SUB, null, make(), undefined, 1), null);
  const ok = kitGhostBombAttach(api.SUB, null, make(), 'curling', 9);
  assert.ok(ok, 'a valid one attaches');
  assert.equal(ok.s3Charge, 1, 'with the charge clamped on arrival too');
  assert.equal(kitGhostBombAttach(api.SUB, null, { kind: 'bomb' }, 'curling', 1), null, 'a non-ghost is refused');
  assert.equal(kitGhostBombAttach(api.SUB, null, { kind: 'storm', ghost: true }, 'curling', 1), null, 'a storm is not a sub bomb');
});

test('two owners never see each other cost, charge or throw speed', async () => {
  const api = await production();
  ground(api, 'record');
  const a = releaseWith(api, 'curling', 100);
  const b = releaseWith(api, 'suction', 100);
  // One real projectile list for both owners, as a single match has.
  const projectiles = makeScene(api);
  api.G.projectiles = projectiles;
  api.G.actors = [a.actor, b.actor];
  a.runner.s3SubHold = 1; b.runner.s3SubHold = 0;
  const subA = kitSubRelease(api.SUB, a.runner, 0, { subReleased: true });
  const subB = kitSubRelease(api.SUB, b.runner, 0, { subReleased: true });
  near(subA.__charge, 1, 'A holds a full Curling charge');
  near(subB.__charge, 0, "B's Suction is not chargeable");
  assert.equal(subA.id, 'curling');
  assert.equal(subB.id, 'suction');

  // Throw them one after the other and check neither bomb picked up the other's
  // numbers, even though both releases are cached on their own runners.
  const throwNow = (owner, release) => {
    owner.actor.weaponRunner.s3Release = release;
    projectiles.throwBomb(owner.actor);
    return projectiles.bombs[projectiles.bombs.length - 1];
  };
  const bombA = throwNow(a, subA);
  const bombB = throwNow(b, subB);
  assert.equal(bombA.s3Sub.id, 'curling');
  near(bombA.s3Charge, 1, "A's bomb kept its charge");
  assert.equal(bombB.s3Sub.id, 'suction');
  assert.equal(bombB.s3Charge, 0, "B's bomb did not inherit A's charge");
  assert.notEqual(bombA.s3Resolved.inkCost, bombB.s3Resolved.inkCost, 'the two subs cost differently');

  // A release cached for one sub cannot steer the other owner's bomb: the charge is
  // only honoured while the cached release still describes the sub being thrown.
  const stale = { ...subA };
  a.actor.weapon.sub = 'suction';
  a.actor.weaponRunner.s3Release = stale;
  const switched = throwNow(a, stale);
  assert.equal(switched.s3Sub.id, 'suction');
  assert.equal(switched.s3Charge, 0, 'a Curling release cannot donate its charge to a Suction throw');
});

test('the gear-scoped sub cost and throw speed survive the release and the throw', async () => {
  const api = await production();
  ground(api, 'record');
  // installGear rewrites the live registry for the duration of one update; the
  // release and the bomb must both read those scaled numbers, and the registry
  // must be back to its pristine state afterwards.
  const { actor, runner } = releaseWith(api, 'curling', 100);
  const sub = api.SUB.curling;
  const before = { inkCost: sub.inkCost, throwSpeed: sub.throwSpeed, throwSpeedMaxCharge: sub.throwSpeedMaxCharge };
  runner.s3SubHold = 1;
  const release = kitSubRelease(api.SUB, runner, 0, { subReleased: true });
  assert.equal(sub.inkCost, before.inkCost, 'reading the release does not mutate the registry');
  assert.equal(release.id, 'curling', 'the release resolved the selected sub');
  assert.equal(release.inkCost, sub.inkCost ?? sub.inkCostFallback, 'and its cost is the live one');
  assert.equal(release.throwSpeed, sub.throwSpeed, 'and so is its tap throw speed');
  assert.equal(release.__inkCostStatus, 'extracted', 'Curling has an extracted ink cost');
  assert.equal(release.inkCostStatus, sub.inkCostStatus, 'and the live object agrees');
  const suctionRelease = kitSubRelease(api.SUB, { a: { weapon: { sub: 'suction' } } }, 0, { sub: true });
  assert.equal(suctionRelease.__inkCostStatus, 'calibrated', "Suction's fallback stays labelled calibrated");
  // installGear's ink saver writes a scaled value onto the LIVE object for the length
  // of one update. The label must follow the template, not the mutated copy.
  const savedCost = sub.inkCost;
  sub.inkCost = savedCost * 0.5;
  try {
    const scaled = kitSubRelease(api.SUB, runner, 0, { subReleased: true });
    assert.equal(scaled.inkCost, savedCost * 0.5, 'the scaled cost is used');
    assert.equal(scaled.__inkCostStatus, 'extracted', 'and its provenance label is unchanged');
  } finally { sub.inkCost = savedCost; }
});

test('parent: a native ghost bomb remains visual after transport disposal and peer adoption', async () => {
  const api = await production(); ground(api, 'record'); const nm = makeNet(api);
  const events = recordBomb(api, nm, 'suction', 0), actor = remoteActor(api, 1, 'suction');
  playEvents(api, nm, events, actor);
  const ghost = api.G.projectiles.bombs.at(-1); assert.equal(ghost.owner, actor, 'wire nid resolves the actual peer proxy');
  api.G.netm = null; actor.remote = false;
  let paints = 0, hits = 0, turf = 0, visuals = 0;
  api.G.paint.splat = () => { paints++; return 1; }; actor.addTurf = amount => {assert.equal(amount,0,'no authoritative turf is credited');turf+=amount;};
  const victim = { team: 0, alive: true, pos: ghost.pos.clone(), damage() { hits++; return false; } };
  api.G.actors = [victim]; api.G.physics.los = () => true;
  api.G.fx = { explosion() { visuals++; } }; ghost.s3Mode = 'stuck'; ghost.fuse = 0;
  api.G.projectiles._updateBombs(1 / 60);
  assert.equal(visuals, 1, 'native explosion presentation remains');
  assert.deepEqual([paints, hits, turf], [0, 0, 0]);
  nm.out.length = 0; nm.recBomb(ghost);
  assert.equal(nm.out.length, 0, 'an adopted ghost cannot be recorded even outside its spawn window');
});


test('S3 Sprinkler extracted parameters and 30F/480F/(480+900)F emission phases', async () => {
  const { SPRINKLER, sprinklerPhase, sprinklerShotFrames } = await import('../runtime/kit-sprinkler.mjs');
  assert.equal(SPRINKLER.inkCost, 60);
  assert.equal(SPRINKLER.inkRecoverStop, 1);
  assert.equal(SPRINKLER.throwSpeed, 67.2);
  assert.equal(SPRINKLER.hp, 120);
  assert.equal(sprinklerPhase(29), -1);
  assert.equal(sprinklerPhase(30), 0);
  assert.equal(sprinklerPhase(479), 0);
  assert.equal(sprinklerPhase(480), 1);
  assert.equal(sprinklerPhase(900), 1);
  assert.equal(sprinklerPhase(1379), 1);
  assert.equal(sprinklerPhase(1380), 2);
  const shots = sprinklerShotFrames(1405);
  assert.deepEqual(shots.slice(0,5), [30,34,38,42,46]);
  assert.ok(shots.includes(480), 'source phase boundary 480F');
  assert.ok(shots.includes(1380), 'source second duration ends at 480+900F');
});

test('native Sprinkler sticks to wall, creates falling owner ink, retires on death without generic explosion', async () => {
  const api=await production();ground(api,'record');
  const {projectiles,actor,bomb}=await throwReal(api,'sprinkler',0);
  assert.equal(bomb.s3Sub.id,'sprinkler');
  assert.equal(bomb.s3Resolved.spec.inkCost,60);
  let initial=true;
  api.G.physics.segment=(_a,_b,out)=>{
    out.hit=initial;initial=false;
    if(out.hit){out.point=new api.THREE.Vector3(0,1,3);out.normal=new api.THREE.Vector3(0,0,-1);}
    return out;
  };
  projectiles._updateBombs(1/60);
  assert.equal(bomb.s3Mode,'sprinkling');
  assert.equal(bomb.fuse,-1,'no Splat Bomb countdown');
  const explode=projectiles._explodeBomb.bind(projectiles);let explosions=0;
  projectiles._explodeBomb=b=>{explosions++;return explode(b);};
  const painted=api.G.paint.__splats;
  // #2149 intentionally widened deployment paint from 0.3m to 1.5m.
  assert.equal(painted.length,1,'one deployment splat before physical spray');
  const [placement]=painted;
  assert.equal(placement.radius,1.5,'#2149 deployment paint radius');
  assert.equal(placement.team,actor.team);
  assert.equal(placement.opts.claimOwner,actor,'deployment paint belongs to the thrower');
  assert.notEqual(placement.opts.kind,'drop');
  const placementCenter=bomb.pos.clone().addScaledVector(bomb.s3Sprinkler.normal,.02);
  near(placement.centre.distanceTo(placementCenter),0,'placement follows wall attachment');
  assert.equal(bomb.s3Sprinkler.spraySequence,0,'no detached spray before the 30F startup');
  const before=painted.length;
  api.G.physics.segment=(_a,to,out)=>{
    out.hit=to.y<1;
    if(out.hit){out.point=new api.THREE.Vector3(to.x,0,to.z);out.normal=new api.THREE.Vector3(0,1,0);}
    return out;
  };
  for(let i=0;i<130;i++){api.G.time+=1/60;projectiles._updateBombs(1/60);}
  assert.ok(bomb.s3Sprinkler.spraySequence>0,'30F startup spawns detached physical droplets');
  assert.ok(painted.length>before,'physical drops paint only when contacting a surface');
  assert.ok(painted.slice(before).every(x=>x.radius===1.4&&x.team===actor.team&&
    x.opts.kind==='drop'&&x.opts.claimOwner===actor),'later splats are only detached owner droplets');
  assert.equal(explosions,0);
  assert.equal(projectiles.bombs.length,1);
  actor.alive=false;projectiles._updateBombs(1/60);
  assert.equal(projectiles.bombs.length,0,'owner death retires native bomb');
  assert.equal(explosions,0,'no generic Splat Bomb explosion');
});

test('one Sprinkler per owner; bounded packet identity and ghost has no paint or hit authority', async () => {
  const api=await production();ground(api,'record');
  const {projectiles,actor,bomb:first}=await throwReal(api,'sprinkler',0);
  projectiles.throwBomb(actor);
  assert.equal(projectiles.bombs.length,1,'same owner native replacement');
  assert.notEqual(projectiles.bombs[0],first);
  const ghost={kind:'bomb',ghost:true,pos:new api.THREE.Vector3(0,2,0),age:0,fuse:-1,team:1,
    vel:new api.THREE.Vector3(),owner:{alive:true},s3Mode:'flight'};
  assert.ok(kitGhostBombAttach(api.SUB,projectiles,ghost,'sprinkler',0));
  assert.equal(ghost.s3Resolved,undefined);
  assert.equal(kitBombTrail(api.SUB,ghost,api.G.paint,projectiles),0);
  assert.deepEqual(kitBombPacket(projectiles.bombs[0]),['sprinkler',0]);
});


test('Autobomb 11.3 source pins ink, chase frames, damage bands and select-nearest semantics',async()=>{
  const {AUTOBOMB,autobombTarget}=await import('../runtime/kit-autobomb.mjs');
  assert.equal(AUTOBOMB.inkCost,55);
  assert.equal(AUTOBOMB.inkRecoverStop,85/60);
  assert.equal(AUTOBOMB.throwSpeed,67.2);
  assert.equal(AUTOBOMB.chaseFrames,150);
  near(AUTOBOMB.groundMaxSpeed,5.4);
  assert.equal(AUTOBOMB.chaseBurstDelayFrames,60);
  assert.deepEqual([AUTOBOMB.damageMax,AUTOBOMB.damageMin],[180,30]);
  assert.deepEqual([AUTOBOMB.damageInnerDistance,AUTOBOMB.damageOuterDistance],[2.85,6.5]);
  const owner={pos:{x:0,y:0,z:0},team:0}, b={owner,team:0,pos:{x:0,y:0,z:0}};
  const actors=[owner,{team:1,alive:true,pos:{x:0,y:0,z:2.2}},{team:1,alive:true,pos:{x:1,y:0,z:1}}];
  assert.equal(autobombTarget(owner,b,{actors}),actors[2]);
});

test('real native Autobomb targets, walks and explodes only after a 60F warning',async()=>{
  const api=await production();ground(api,'record');
  // The chase still has a floor after the single landing sweep. Supply that
  // support to the separate contact-clearance probe as well.
  api.G.physics.raycast=(o,d,len,h)=>{h.hit=d.y<0&&o.y>=0&&o.y+d.y*len<=0;
    if(h.hit){h.point.set(o.x,0,o.z);h.normal.set(0,1,0);}return h;};
  const {projectiles,actor,bomb}=await throwReal(api,'autobomb',0);
  assert.equal(bomb.s3Sub.id,'autobomb');
  assert.equal(bomb.s3Resolved.spec.inkCost,55);
  const e={team:1,alive:true,pos:new api.THREE.Vector3(0,0,2),form:'kid',hp:100,
    damage(dmg){this.hp-=dmg;return true;}};
  api.G.actors=[actor,e];api.G.physics.los=()=>true;
  let first=true;
  api.G.physics.segment=(_a,_b,out)=>{
    out.hit=first;first=false;
    if(out.hit){out.point=new api.THREE.Vector3(0,0,0);out.normal=new api.THREE.Vector3(0,1,0);}
    return out;
  };
  projectiles._updateBombs(1/60);
  assert.equal(bomb.s3Mode,'chasing');assert.equal(bomb.fuse,-1);
  const before=bomb.pos.z;let warning=-1;
  for(let i=0;i<200&&projectiles.bombs.length;i++){
    projectiles._updateBombs(1/60);
    if(bomb.fuse>=0){warning=i;break;}
  }
  assert.ok(bomb.pos.z>before+.2,'real chase moves towards tracked victim');
  assert.ok(warning>=30,'chase cannot explode immediately');
  assert.ok(bomb.fuse>0&&bomb.fuse<=1,'1s countdown after reaching target');
  assert.deepEqual(kitBombPacket(bomb),['autobomb',0]);
  let explosions=0;
  const native=projectiles._explodeBomb.bind(projectiles);
  projectiles._explodeBomb=b=>{explosions++;return native(b);};
  for(let i=0;i<120&&projectiles.bombs.length;i++)projectiles._updateBombs(1/60);
  assert.equal(explosions,1,'the native bomb blast owns paint/hit exactly once');
  assert.equal(projectiles.bombs.length,0);
});

test('Autobomb no target arms the community-observed 60F warning, and network ghosts have no kit combat authority',async()=>{
  const api=await production();ground(api,'record');
  const {projectiles,actor,bomb}=await throwReal(api,'autobomb',0);
  api.G.actors=[actor];let first=true;
  api.G.physics.segment=(_a,_b,out)=>{
    out.hit=first;first=false;
    if(out.hit){out.point=new api.THREE.Vector3(0,0,0);out.normal=new api.THREE.Vector3(0,1,0);}
    return out;
  };
  projectiles._updateBombs(1/60);assert.equal(bomb.fuse,-1);
  for(let i=0;i<12;i++)projectiles._updateBombs(1/60);
  assert.ok(bomb.fuse>.8&&bomb.fuse<=1,'ordinary no-target warning, distinct from the 180F no-received-target fallback');
  assert.deepEqual(kitBombPacket(bomb),['autobomb',0]);
  const ghost={kind:'bomb',ghost:true,pos:new api.THREE.Vector3(),age:0,fuse:-1,team:1,
    vel:new api.THREE.Vector3(),owner:{alive:true}};
  assert.ok(kitGhostBombAttach(api.SUB,projectiles,ghost,'autobomb',0));
  assert.equal(ghost.s3Resolved,undefined);
  assert.equal(kitBombTrail(api.SUB,ghost,api.G.paint,projectiles),0);
});

test('Autobomb fuse admission follows a real landed chase, not a new terrain hit every frame', () => {
  const spec = KIT_SUBS.autobomb;
  const native = { s3Resolved: { spec }, s3Mode: 'chasing', fuse: 1, s3Auto: { phase: 'countdown' } };
  assert.equal(kitBombKeepsFuse(native), true, 'ground-armed chasing bomb may explode after walking away from initial contact');
  assert.equal(kitBombKeepsFuse({ ...native, fuse: -1 }), false, 'unarmed tracking has no free detonation');
  assert.equal(kitBombKeepsFuse({ ...native, s3Auto: null }), false, 'a bomb that never landed is not fuse-authoritative');
  assert.equal(kitBombKeepsFuse({ ...native, s3Mode: 'flight' }), false, 'a flying bomb has no grounded chase fuse');
  assert.equal(kitBombKeepsFuse({ ...native, ghost: true, s3Resolved: null }), false, 'unverified ghost cannot gain owner fuse authority');
});


test('full installer Curling trail uses the emitted floor projection and skips a missing floor', async () => {
  const { fixture } = await import('./source-fixture.mjs');
  const f = await fixture({fullRuntime:true,productionComposition:true,realProjectiles:true,
    extraExports:"export {kitBombTrail as nativeTrail} from './patches/splatoon3/runtime/kit-subs.mjs';"});
  const actor=f.make('roller');actor.weapon={...actor.weapon,sub:'curling'};actor.weaponRunner.reset();
  const projectiles=f.G.projectiles;projectiles.throwBomb(actor);
  const bomb=projectiles.bombs.at(-1);assert.equal(bomb.s3Resolved.spec.id,'curling');
  bomb.s3Mode='rolling';bomb.pos.set(2,1.5,3);
  let reach=-1,stamps=0,point=null;
  f.G.physics.raycast=(origin,down,maxDistance,out)=>{
    reach=maxDistance;assert.equal(down.x,0);assert.equal(down.y,-1);assert.equal(down.z,0);
    out.hit=true;out.point.set(origin.x,0,origin.z);out.normal.set(0,1,0);return out;
  };
  const paint={splat(p){stamps++;point=Array.from(p.toArray());return 1;}};
  assert.equal(f.nativeTrail(f.SUB,bomb,paint,projectiles),1);
  assert.equal(reach,2);assert.deepEqual(point,[2,.1,3]);
  const reused=bomb.s3TrailPoint;
  f.G.physics.raycast=(_o,_d,maxDistance,out)=>{reach=maxDistance;out.hit=false;return out;};
  assert.equal(f.nativeTrail(f.SUB,bomb,paint,projectiles),0);
  assert.equal(stamps,1,'missing floor emits no paint stamp');assert.equal(bomb.s3TrailPoint,reused);
});
