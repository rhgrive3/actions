import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { installAllSpecials } from '../runtime/all-specials.mjs';
import { dryRefillGrateAhead } from '../runtime/bot-ai-roller.mjs';
import {
  botClearShot,
  botSplattercolorImpaired,
  botScreenAvoidSteer,
} from '../runtime/bot-combat-quality.mjs';
import {
  hasActiveSpecialScreens,
  isSegmentBlockedByEnemyScreen,
} from '../runtime/bot-cover-perception.mjs';
import {
  damageBigBubblerFromArea,
  clearBigBubblers,
  bigBubblerDomes,
  installKitBigBubbler,
} from '../runtime/kit-big-bubbler.mjs';
import { installTrizookaPierce } from '../runtime/trizooka-collision.mjs';
import { nativeFixture } from '../../native-stages/tests/fixture.mjs';
import { buildSourceBVH } from '../../native-stages/runtime/source-convert.mjs';

const specialsSource = fs.readFileSync(new URL('../runtime/all-specials.mjs', import.meta.url), 'utf8');
const combatQualitySource = fs.readFileSync(new URL('../runtime/bot-combat-quality.mjs', import.meta.url), 'utf8');
const coverPerceptionSource = fs.readFileSync(new URL('../runtime/bot-cover-perception.mjs', import.meta.url), 'utf8');
const bigBubblerSource = fs.readFileSync(new URL('../runtime/kit-big-bubbler.mjs', import.meta.url), 'utf8');
const specialVfxSource = fs.readFileSync(new URL('../runtime/special-vfx.mjs', import.meta.url), 'utf8');

function extractDeclarations(text) {
  const map = new Map();
  for (const node of parse(text, { sourceType: 'module', ecmaVersion: 'latest' }).body) {
    const decl = node.declaration || node;
    if (decl.type === 'FunctionDeclaration' && decl.id?.name) {
      map.set(decl.id.name, text.slice(decl.start, decl.end));
    }
  }
  return map;
}

const specialFns = extractDeclarations(specialsSource);
const bigBubblerFns = extractDeclarations(bigBubblerSource);
const vfxFns = extractDeclarations(specialVfxSource);

function compileFn(code, env = {}) {
  return vm.runInNewContext(`(${code})`, env);
}

// ============================================================================
// 1. all-specials.mjs: Ultra Stamp zero-delete, Tenta groundAt cache, selectTargets
// ============================================================================

test('all-specials: Ultra Stamp eliminates delete deopts and reuses frozen EMPTY_ACTORS', () => {
  assert.equal(specialsSource.includes('delete system.kitDefenseCandidate'), false);
  assert.equal(specialsSource.includes('delete system._blastBurst'), false);
  assert.match(specialsSource, /const EMPTY_ACTORS\s*=\s*Object\.freeze\(\[\]\)/);
  assert.equal(specialsSource.includes('[...rt.api.G.actors]'), false);

  class Actor {
    constructor(team = 0) {
      this.team = team;
      this.alive = true;
      this.pos = new THREE.Vector3();
      this.vel = new THREE.Vector3();
      this.input = {};
    }
    update() {}
    _startSpecial() {}
    takeDamage() {}
    clearSpecial() {}
  }
  class Projectiles {
    constructor() {
      this.list = [];
      this._pool = [];
      this._stepCalls = 0;
      this._blastCalls = 0;
    }
    _new() { return {}; }
    _step(p) {
      this._stepCalls++;
      // During thrown stamp step, game.actors must be the frozen EMPTY_ACTORS
      assert.equal(Object.isFrozen(G.actors), true);
      assert.equal(G.actors.length, 0);
      this.kitDefenseCandidate(p);
      this._blastBurst(p, new THREE.Vector3(1, 0, 2));
    }
    kitDefenseCandidate() {
      // Inside defense candidate, real actors must be visible
      assert.equal(G.actors.length, 2);
      return null;
    }
    _blastBurst() {
      this._blastCalls++;
      // Inside blast burst, real actors must be visible
      assert.equal(G.actors.length, 2);
    }
    applyHit() {}
    update() {}
    clear() {}
  }

  const realActors = [new Actor(0), new Actor(1)];
  const system = new Projectiles();
  const G = {
    actors: realActors,
    time: 1,
    projectiles: system,
    physics: {
      raycast() { return { hit: false, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), dist: 99 }; },
    },
  };

  installAllSpecials({ Actor, Projectiles, THREE, G, SPECIALS: {} });

  const stampProj = {
    alive: true,
    s3AllSpecial: 'ultraStamp',
    s3AllSpecialMode: 'throw',
    s3AllSpecialFlight: { straightFrames: 10, gravity: 0, drag: 0, stampThrow: true },
    owner: realActors[0],
    team: 0,
    prev: new THREE.Vector3(0, 1, 0),
    pos: new THREE.Vector3(0, 1, 0),
    vel: new THREE.Vector3(0, 0, 10),
    age: 0,
    maxAge: 2,
  };
  system.list.push(stampProj);

  // Verify no own properties kitDefenseCandidate / _blastBurst are added or deleted on system
  assert.equal(Object.prototype.hasOwnProperty.call(system, 'kitDefenseCandidate'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(system, '_blastBurst'), false);

  system._step(stampProj, 1 / 60);

  assert.equal(Object.prototype.hasOwnProperty.call(system, 'kitDefenseCandidate'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(system, '_blastBurst'), false);
  assert.equal(G.actors, realActors);
  assert.equal(system._stepCalls >= 1, true);
  assert.equal(system._blastCalls >= 1, true);
});

test('all-specials: advanceTentaMissile caches scatter groundAt() when stationary and refreshes on move or pool reuse', () => {
  let groundAtCalls = 0;
  const tentaGroundCache = new WeakMap();
  const advanceTentaMissile = compileFn(specialFns.get('advanceTentaMissile'), {
    tentaGroundCache,
    tentaTargetAlive: (_rt, t) => Boolean(t && t.alive),
    finite3: (v) => Boolean(v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)),
    finite: (n) => Number.isFinite(n),
    actorLife: (a) => a.life || 1,
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    groundAt: (_rt, from, out) => {
      groundAtCalls++;
      out.set(from.x, from.y - 1, from.z);
      return out;
    },
    TENTA_RISE_TIME: 0.45,
    TENTA_CRUISE_SPEED: 28,
    TENTA_MISSILE_LIFE: 4.5,
    TENTA_DROP_DURATION: 1.0,
    FPS: 60,
  });

  const rt = {
    api: { THREE, G: { level: { blocks: [], staticBlockCount: 0 } } },
    v12: new THREE.Vector3(),
    up: new THREE.Vector3(0, 1, 0),
  };
  const target = { alive: true, life: 1, pos: new THREE.Vector3(10, 2, 10) };
  const targetGround = new Map();
  const p = {
    pos: new THREE.Vector3(0, 1, 0),
    vel: new THREE.Vector3(),
    s3TentaTargetActor: target,
    s3TentaTargetLife: 1,
    s3TentaOffsetX: 1.5,
    s3TentaOffsetZ: -1.5,
    s3TentaTarget: new THREE.Vector3(),
    s3TentaDescending: false,
    s3TentaAge: 0,
    s3TentaDirection: new THREE.Vector3(0, 0, 1),
    s3TentaOriginY: 1,
  };

  // Frame 1: 1 call for base target ground + 1 call for scatter offset = 2 calls
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 1);
  assert.equal(groundAtCalls, 2);
  assert.deepEqual([p.s3TentaTarget.x, p.s3TentaTarget.y, p.s3TentaTarget.z], [11.5, 0, 8.5]);

  // Frame 2 (same epoch, stationary target): 0 additional calls
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 1);
  assert.equal(groundAtCalls, 2);

  // Frame 3 (new epoch, target stationary): base groundAt runs (1), scatter cache hits (0) -> 3 total

  advanceTentaMissile(rt, p, 1 / 60, targetGround, 2);
  assert.equal(groundAtCalls, 3);

  // Frame 4 (target moved >= 1e-4): both base and scatter groundAt run -> 5 total
  target.pos.x = 12;
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  assert.equal(groundAtCalls, 5);
  assert.deepEqual([p.s3TentaTarget.x, p.s3TentaTarget.y, p.s3TentaTarget.z], [13.5, 0, 8.5]);

  // Pooled reuse: assigning a fresh s3TentaTarget Vector3 invalidates cache even at same coordinates
  p.s3TentaTarget = new THREE.Vector3();
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  assert.equal(groundAtCalls, 6);
  assert.deepEqual([p.s3TentaTarget.x, p.s3TentaTarget.y, p.s3TentaTarget.z], [13.5, 0, 8.5]);

  // Physics world switch invalidates scatter cache
  rt.api.G ||= {};
  rt.api.G.physics = { id: 'world-2' };
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  assert.equal(groundAtCalls, 7);

  // Dynamic blocks (blocks.length > staticBlockCount) bypass scatter cache every frame
  rt.api.G.level = { blocks: [1, 2], staticBlockCount: 1 };
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  assert.equal(groundAtCalls, 8);
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  assert.equal(groundAtCalls, 9);
  // A conventional tower stage mutates existing blocks in place.
  delete rt.api.G.level.staticBlockCount;
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  assert.equal(groundAtCalls, 11);
  rt.api.G.level.staticBlockCount = 2;
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 3);
  target.pos.x += 5e-5;
  advanceTentaMissile(rt, p, 1 / 60, targetGround, 4);
  assert.equal(groundAtCalls, 14, 'even a tiny move can cross a ledge');
});

test('all-specials: selectTargets preserves exact sort order and Rainmaker barrier without spreading G.actors', () => {
  const actorStates = new WeakMap();
  const barrier = { id: 'barrier', team: -1, alive: true, isRainmakerBarrier: true, pos: new THREE.Vector3(0.2, 1, 12) };
  const selectTargets = compileFn(specialFns.get('selectTargets'), {
    actorStates,
    gearCurve: (_ap, lo) => lo,
    rainmakerBarrierTarget: () => barrier,
    aimDirection: (_rt, _actor, out) => out.set(0, 0, 1),
    tentaTargetAlive: (_rt, t) => Boolean(t && t.alive),
    finite3: (v) => Boolean(v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)),
  });

  const actor = { team: 0, pos: new THREE.Vector3(0, 1, 0), specialActive: { id: 'tentaMissiles' } };
  // Dot product with (0,0,1) orders from most centered to widest angle:
  // eCenter (x=0.1, z=16 -> dot~0.99998) > barrier (x=0.2, z=12 -> dot~0.99986) > eWide (x=0.5, z=8 -> dot~0.99805)
  const eWide = { id: 'wide', team: 1, alive: true, pos: new THREE.Vector3(0.5, 1, 8) };
  const eCenter = { id: 'center', team: 1, alive: true, pos: new THREE.Vector3(0.1, 1, 16) };
  const ally = { id: 'ally', team: 0, alive: true, pos: new THREE.Vector3(0, 1, 5) };

  const actors = [actor, ally, eWide, eCenter];
  let iteratorCalls = 0;
  Object.defineProperty(actors, Symbol.iterator, {
    value() {
      iteratorCalls++;
      return Array.prototype[Symbol.iterator].call(this);
    },
  });

  const rt = {
    api: { THREE, G: { actors } },
    v0: new THREE.Vector3(),
    v1: new THREE.Vector3(),
  };

  const selected = selectTargets(rt, actor, 5);
  assert.equal(iteratorCalls, 0, 'G.actors must not be spread-iterated');
  assert.deepEqual(Array.from(selected, (a) => a.id), ['center', 'barrier', 'wide']);
});

// ============================================================================
// 2. bot-ai-roller.mjs: dryRefillGrateAhead probe reduction, caching, parity
// ============================================================================

test('bot-ai-roller: dryRefillGrateAhead caches within TTL, invalidates on move/time, and keeps 0/1/2 parity', () => {
  let probeCalls = 0;
  let grateAtX = 0.85;
  const physics = {
    groundProbe(x, _z, _y, _up, _down, _foot, out) {
      probeCalls++;
      out.hit = true;
      out.y = 0;
      out.paintable = true;
      out.grate = Math.abs(x - grateAtX) <= 0.25;
      return out;
    },
  };
  const G = { time: 10.0, physics, level: { blocks: [], staticBlockCount: 0 } };
  const actor = {
    pos: new THREE.Vector3(0, 0, 0),
    vel: new THREE.Vector3(8.0, 0, 0),
    ground: { hit: true, y: 0, grate: false },
  };
  const move = { x: 1, z: 0 };
  const PLAYER = { footRadius: 0.32, runDecel: 35, runDecelKnee: 4.0, runDecelMin: 0.3 };

  // First call: braking path crosses grate -> returns 2, with far fewer probes than legacy 34
  const r1 = dryRefillGrateAhead(G, actor, move, 1 / 60, PLAYER);
  assert.equal(r1, 2);
  assert.ok(probeCalls < 12, `expected reduced probe count (<12), got ${probeCalls}`);

  // Second call within TTL (0.016s < 0.05s) at same pos/vel: reuses cache with 0 groundProbe calls!
  const beforeCached = probeCalls;
  G.time = 10.016;
  const r2 = dryRefillGrateAhead(G, actor, move, 1 / 60, PLAYER);
  assert.equal(r2, 2);
  assert.equal(probeCalls - beforeCached, 0, 'cached lookahead should run 0 groundProbes');

  // After TTL expires (>= 0.05s) and grate is gone -> refreshes and returns 0
  grateAtX = 99;
  G.time = 10.06;
  const r3 = dryRefillGrateAhead(G, actor, move, 1 / 60, PLAYER);
  assert.equal(r3, 0);

  // A narrow corner is hit by the first 10cm sample only.
  physics.groundProbe = (x,y,z,u,d,r,out) => {
    probeCalls++; out.hit = true; out.grate = x > .08 && x <= .10;
  };
  G.time += .06;
  assert.equal(dryRefillGrateAhead(G, actor, move, 1/60, PLAYER), 2);
  actor.pos.x += .03;
  assert.equal(dryRefillGrateAhead(G, actor, move, 1/60, PLAYER), 0);
  actor.pos.x = 0;
  physics.groundProbe = (x,y,z,u,d,r,out) => {
    probeCalls++; out.hit = true; out.grate = Math.abs(x - grateAtX) <= .25;
  };
  // Stationary actor steering into nearby grate -> returns 1
  actor.vel.set(0, 0, 0);
  grateAtX = 0.45;
  G.time = 10.12;
  const r4 = dryRefillGrateAhead(G, actor, move, 1 / 60, PLAYER);
  assert.equal(r4, 1);

  // Low-speed direction flip within TTL must invalidate cache
  const beforeFlip = probeCalls;
  move.x = -0.12; move.z = 0;
  G.time = 10.13;
  dryRefillGrateAhead(G, actor, move, 1 / 60, PLAYER);
  move.x = 0.12; move.z = 0;
  G.time = 10.14;
  dryRefillGrateAhead(G, actor, move, 1 / 60, PLAYER);
  assert.ok(probeCalls > beforeFlip, 'low-speed direction flip must trigger fresh probes');

  // Ground normal change within TTL must invalidate cache
  const beforeNormal = probeCalls;
  actor.ground.normal = { x: 0.2, y: 0.98, z: 0 };
  G.time = 10.145;
  dryRefillGrateAhead(G, actor, move, 1 / 60, PLAYER);
  assert.ok(probeCalls > beforeNormal, 'ground normal change must trigger fresh probes');
});

// ============================================================================
// 3. bot-combat-quality.mjs & bot-cover-perception.mjs: zero descriptor alloc + O(1) screen guard
// ============================================================================

test('bot perception & combat quality: Proxy-safe s3 descriptor check and O(1) screen skip', () => {
  assert.equal(combatQualitySource.includes('getOwnPropertyDescriptor'), true);
  assert.equal(coverPerceptionSource.includes('getOwnPropertyDescriptor'), true);

  // Sealed throwing-get Proxy must never trigger its get trap even when owning 's3'
  const hiddenProxy = new Proxy({}, {
    get(_t, prop) {
      throw new Error(`Illegal read of ${String(prop)} on hidden target`);
    },
  });
  const hiddenOwnS3Proxy = new Proxy({ s3: { screen: { until: 20 } } }, {
    get(_t, prop) {
      throw new Error(`Illegal read of ${String(prop)} on hidden target owning s3`);
    },
  });
  assert.equal(botSplattercolorImpaired(hiddenProxy, 10), false);
  assert.equal(botSplattercolorImpaired(hiddenOwnS3Proxy, 10), false);

  // O(1) screen count === 0 must never even access _s3AllSpecialObjects
  let listAccessed = 0;
  const projectiles = {
    _s3ScreenCount: 0,
    get _s3AllSpecialObjects() {
      listAccessed++;
      return [];
    },
  };
  const G = { projectiles, time: 10 };
  const actor = { team: 0, pos: new THREE.Vector3(0, 1, 0) };
  const from = new THREE.Vector3(0, 1, 0);
  const to = new THREE.Vector3(0, 1, 10);

  assert.equal(hasActiveSpecialScreens(G), false);
  assert.equal(isSegmentBlockedByEnemyScreen(G, actor, from, to, hiddenProxy), false);
  assert.equal(listAccessed, 0);

  const brain = {
    seeTimer: 2.0,
    hasLastSeen: true,
    lastSeenPos: new THREE.Vector3(0, 1, 10),
    target: hiddenProxy,
  };
  assert.equal(botClearShot(brain, 'shooter', G, actor), true);
  assert.equal(listAccessed, 0);

  const move = { x: 0, z: 1 };
  assert.equal(botScreenAvoidSteer(G, actor, move), false);
  assert.equal(listAccessed, 0);

  // When an active enemy screen exists (_s3ScreenCount = 1), LOS is blocked
  const activeScreen = {
    kind: 'screen',
    phase: 'active',
    dead: false,
    team: 1,
    age: 2.0,
    landedAt: 0.0,
    pos: new THREE.Vector3(0, 0, 5),
    normal: new THREE.Vector3(0, 0, 1),
    width: 6,
    height: 4,
  };
  const GActive = {
    projectiles: { _s3ScreenCount: 1, _s3AllSpecialObjects: [activeScreen] },
    time: 10,
  };
  assert.equal(hasActiveSpecialScreens(GActive), true);
  assert.equal(isSegmentBlockedByEnemyScreen(GActive, actor, from, to, hiddenProxy), true);
  assert.equal(botClearShot(brain, 'shooter', GActive, actor), false);
});

// ============================================================================
// 4. kit-big-bubbler.mjs: empty fast-path & splice-safe direct iteration
// ============================================================================

test('kit-big-bubbler: damageBigBubblerFromArea early-returns when empty and handles mid-loop splice safely', () => {
  const areaFnBody = bigBubblerFns.get('damageBigBubblerFromArea');
  assert.ok(areaFnBody);
  assert.equal(areaFnBody.includes('[domes, remoteDomes]'), false);
  assert.equal(areaFnBody.includes('[...pool]'), false);

  const scene = { add() {}, remove() {} };
  const G = {
    scene,
    time: 1,
    actors: [],
    events: { emit() {} },
    physics: {
      raycast() { return { hit: false, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), dist: 99 }; },
    },
    paint: { splat() {} },
    fx: { burst() {}, splash() {} },
  };
  class DummyActor { update() {} _startSpecial() {} takeDamage() {} }
  class DummyProjectiles { update() {} _step() {} clear() {} }
  installKitBigBubbler({ THREE, G, SPECIALS: {}, FX: null, Projectiles: DummyProjectiles, Actor: DummyActor });
  clearBigBubblers('test-setup');

  // Empty pools: must return 0 without touching attacker/center
  const untouched = new Proxy({}, {
    get() { throw new Error('Should not read properties when no domes exist'); },
  });
  assert.equal(damageBigBubblerFromArea(untouched, untouched, 5, 100, 'NiceBall'), 0);

  const owner1 = { id: 'o1', netId: 'o1', team: 1, alive: true, pos: new THREE.Vector3(0, 0, 0) };
  const owner2 = { id: 'o2', netId: 'o2', team: 1, alive: true, pos: new THREE.Vector3(1, 0, 0) };
  const mkDome = (id, owner, x) => ({
    id,
    owner,
    ownerId: owner.id,
    team: 1,
    activation: 1,
    pos: new THREE.Vector3(x, 0, 0),
    radius: 3.0,
    emitterY: 3.0,
    hp: 100,
    hpMax: 9200,
    fieldHp: 100,
    fieldHpMax: 2000,
    damageProgress: 0,
    ignited: true,
    alive: true,
    remote: false,
    group: null,
  });
  const domes = bigBubblerDomes();
  domes.push(mkDome('d1', owner1, 0), mkDome('d2', owner2, 1));

  const attacker = { id: 'atk', team: 0, alive: true, remote: false };
  // Large enough area damage to destroy both domes in one call (d1 splices out mid-loop; d2 must NOT be skipped)
  const totalDmg = damageBigBubblerFromArea(attacker, new THREE.Vector3(0.5, 0, 0), 5.0, 500, 'NiceBall');
  assert.ok(totalDmg > 0, 'both domes must receive area damage');
  assert.equal(domes.length, 0);
  clearBigBubblers('test-cleanup');
});

// ============================================================================
// 5. trizooka-collision.mjs: scratch reuse & re-entrancy safety
// ============================================================================

test('trizooka-collision: installTrizookaPierce reuses scratch safely across re-entrant _step calls', () => {
  const hitsApplied = [];
  class MockProjectiles {
    _step(p, dt) {
      p.prev.copy(p.pos);
      p.pos.addScaledVector(p.vel, dt);
    }
    applyHit(attacker, victim, dmg) {
      hitsApplied.push({ attacker: attacker.id, victim: victim.id, dmg });
      // Trigger a nested re-entrant _step on a second Trizooka projectile mid-callback
      if (victim.id === 'v1' && !outerProj._didReenter) {
        outerProj._didReenter = true;
        this._step(innerProj, 1 / 60);
      }
    }
    _blastBurst() {}
  }

  const shooter = { id: 's', team: 0, alive: true, pos: new THREE.Vector3(0, 1, 0) };
  const v1 = { id: 'v1', team: 1, alive: true, form: 'kid', pos: new THREE.Vector3(0, 0, 2) };
  const v2 = { id: 'v2', team: 1, alive: true, form: 'kid', pos: new THREE.Vector3(0, 0, 4) };
  const v3 = { id: 'v3', team: 1, alive: true, form: 'kid', pos: new THREE.Vector3(10, 0, 2) };
  const G = {
    actors: [shooter, v1, v2, v3],
    physics: {
      raycast() { return { hit: false, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), dist: 99 }; },
    },
    level: { blocks: [] },
  };
  const PLAYER = { radius: 0.4, kidH: 1.6, squidH: 0.6 };

  installTrizookaPierce(MockProjectiles, G, PLAYER);
  const sys = new MockProjectiles();

  const outerProj = {
    id: 'outer',
    alive: true,
    wid: 'trizooka',
    s3PierceActors: true,
    damageOwner: true,
    owner: shooter,
    team: 0,
    dmg: 220,
    damage: 220,
    prev: new THREE.Vector3(0, 1, 0),
    pos: new THREE.Vector3(0, 1, 0),
    vel: new THREE.Vector3(0, 0, 360),
    age: 0.1,
  };
  const innerProj = {
    id: 'inner',
    alive: true,
    wid: 'trizooka',
    s3PierceActors: true,
    damageOwner: true,
    owner: shooter,
    team: 0,
    dmg: 220,
    damage: 220,
    prev: new THREE.Vector3(10, 1, 0),
    pos: new THREE.Vector3(10, 1, 0),
    vel: new THREE.Vector3(0, 0, 360),
    age: 0.1,
  };

  sys._step(outerProj, 1 / 60);

  // Outer must hit BOTH v1 and v2 in order, and nested inner must hit v3 without clobbering outer's hits array
  assert.deepEqual(
    hitsApplied.map((h) => `${h.attacker}->${h.victim}`),
    ['s->v1', 's->v3', 's->v2'],
  );
});

// ============================================================================
// 6. special-vfx.mjs: Reefslider groundBelow 0.05m cache & tentaHud outsideBrackets skip
// ============================================================================

test('special-vfx: cachedGroundBelow reuses result under 0.05m displacement and refreshes at >= 0.05m', () => {
  let raycastCalls = 0;
  const cachedGroundBelow = compileFn(vfxFns.get('cachedGroundBelow'), {
    groundBelow: (_self, a) => {
      raycastCalls++;
      return a.pos.y - 1.0;
    },
  });

  const actor = { pos: new THREE.Vector3(5, 1.5, 5) };
  const cache = {};
  const g1 = cachedGroundBelow({}, actor, cache);
  assert.equal(raycastCalls, 1);
  assert.equal(g1, 0.5);

  // Move by 0.02m (< 0.05m): cache hit
  actor.pos.x = 5.02;
  const g2 = cachedGroundBelow({}, actor, cache);
  assert.equal(raycastCalls, 1);
  assert.equal(g2, 0.5);

  // Move by 0.06m (>= 0.05m): cache miss, recomputes
  actor.pos.x = 5.08;
  actor.pos.y = 2.0;
  const g3 = cachedGroundBelow({}, actor, cache);
  assert.equal(raycastCalls, 2);
  assert.equal(g3, 1.0);
});

test('special-vfx: tentaHud outsideBrackets skips redundant setAttribute("d", ...) when unchanged', () => {
  assert.match(specialVfxSource, /ob\._lastX\s*!==\s*x\s*\|\|\s*ob\._lastY\s*!==\s*y/);
  assert.match(specialVfxSource, /if\s*\(ob\._lastD\s*!==\s*d\)/);
});

// ============================================================================
// 7. native-physics.mjs: _inheritThinTrimPaint static triangle cache + partial overlap safety
// ============================================================================

function buildSyntheticTrimStage() {
  // Triangle 0: thick non-paintable slab at y=2.0, x in [0, 4], z in [0, 4] (NO paintable floor below)
  // Triangle 1: large non-paintable trim at y=1.03, x in [-10, 0], z in [0, 10]
  // Triangle 2: small paintable floor at y=1.00, x in [-2, 0], z in [0, 2] (only partially overlaps Triangle 1!)
  const tris = [
    { verts: [0, 2, 0, 0, 2, 4, 4, 2, 0], flags: 1, obj: 0, face: -1 },
    { verts: [-10, 1.03, 0, -10, 1.03, 10, 0, 1.03, 0], flags: 1, obj: 1, face: -1 },
    { verts: [-2, 1.0, 0, -2, 1.0, 2, 0, 1.0, 0], flags: 3, obj: 2, face: 0 },
  ];
  const triCount = tris.length;
  const triangles = new Float32Array(triCount * 9);
  const normals = new Float32Array(triCount * 3);
  const flags = new Uint32Array(triCount);
  const objectIds = new Uint32Array(triCount);
  const triangleFace = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) {
    triangles.set(tris[i].verts, i * 9);
    normals.set([0, 1, 0], i * 3);
    flags[i] = tris[i].flags;
    objectIds[i] = tris[i].obj;
    triangleFace[i] = tris[i].face;
  }
  const bvh = buildSourceBVH(triangles);
  return {
    manifest: {
      id: 'synthetic-trim-cache-test',
      bounds: [[-20, -5, -20], [20, 10, 20]],
      spawnPads: [[0, 0, 0], [0, 0, 5]],
      spawnBarrier: 1.5,
      objects: [
        { name: 'ThickSlab', material: 'Concrete', collidable: true, paintable: false, grate: false, glass: false, bounds: [[0, 2, 0], [4, 2, 4]] },
        { name: 'LargeTrim', material: 'Trim', collidable: true, paintable: false, grate: false, glass: false, bounds: [[-10, 1.03, 0], [0, 1.03, 10]] },
        { name: 'SmallPaintFloor', material: 'GroundRepeat', collidable: true, paintable: true, grate: false, glass: false, bounds: [[-2, 1, 0], [0, 1, 2]] },
      ],
      faces: [
        { id: 0, object: 2, origin: [-2, 1, 0], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], su: 2, sv: 2, nu: 2, nv: 2, maskOffset: 0, maskLength: 4, bounds: [[-2, 1, 0], [0, 1, 2]] },
      ],
      materials: {},
    },
    triangles,
    normals,
    flags,
    objectIds,
    triangleFace,
    nodes: bvh.nodes,
    order: bvh.order,
    mask: new Uint8Array(4).fill(1),
  };
}

test('native-physics: _inheritThinTrimPaint caches thick non-paintable triangles (2) and preserves partial-overlap accuracy (1)', async () => {
  const { NativeLevel, NativePhysics } = await nativeFixture({ includeCharacter: false });
  const level = new NativeLevel(buildSyntheticTrimStage());
  const physics = new NativePhysics(level);

  let rayCalls = 0;
  const origRay = physics.world.ray.bind(physics.world);
  physics.world.ray = function (...args) {
    rayCalls++;
    return origRay(...args);
  };
  physics.world.hasCanonicalRay = () => true;

  // Case A: Thick non-paintable triangle (id 0) — first probe inspects & caches 2, second probe skips trim raycast!
  rayCalls = 0;
  const outA1 = physics.groundProbe(1, 3, 1, 0.5, 5, 0, physics.createGroundHit(), false);
  assert.equal(outA1.hit, true);
  assert.equal(outA1.face, -1);
  assert.equal(physics._trimPaintCache[0], 2);
  assert.equal(rayCalls, 1, 'thick non-paintable triangle should skip secondary trim raycast immediately once proven empty');

  rayCalls = 0;
  const outA2 = physics.groundProbe(0.5, 3, 0.5, 0.5, 5, 0, physics.createGroundHit(), false);
  assert.equal(outA2.hit, true);
  assert.equal(outA2.face, -1);
  assert.equal(rayCalls, 1, 'subsequent probe on cached thick triangle must only run 1 primary raycast');

  // Case B: Large partial-overlap trim (id 1) — MUST cache 1 (not 2) so both covered & uncovered regions are exact!
  rayCalls = 0;
  const outCovered = physics.groundProbe(-0.5, 2, 0.5, 0.5, 5, 0, physics.createGroundHit(), false);
  assert.equal(outCovered.hit, true);
  assert.equal(physics._trimPaintCache[1], 1);
  assert.equal(outCovered.face, 0, 'overlapping portion must inherit paintable floor below');
  assert.equal(rayCalls, 2);

  rayCalls = 0;
  const outUncovered = physics.groundProbe(-8, 2, 1, 0.5, 5, 0, physics.createGroundHit(), false);
  assert.equal(outUncovered.hit, true);
  assert.equal(outUncovered.face, -1, 'non-overlapping portion of same large triangle must NOT falsely inherit paint');
  assert.equal(rayCalls, 2);
});
