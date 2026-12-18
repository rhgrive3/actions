import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { installAllSpecials } from '../runtime/all-specials.mjs';

const specialsSource = fs.readFileSync(new URL('../runtime/all-specials.mjs', import.meta.url), 'utf8');
const subsSource = fs.readFileSync(new URL('../runtime/all-subs.mjs', import.meta.url), 'utf8');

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
const subFns = extractDeclarations(subsSource);

function compileFn(code, env = {}) {
  return vm.runInNewContext(`(${code})`, env);
}

function makeRuntime(system) {
  const rt = {
    api: { THREE, G: { actors: [], time: 10, physics: null, projectiles: system } },
    system,
    up: new THREE.Vector3(0, 1, 0),
    down: new THREE.Vector3(0, -1, 0),
    hit: { hit: false, point: new THREE.Vector3(), normal: new THREE.Vector3() },
  };
  for (let i = 0; i < 16; i++) rt['v' + i] = new THREE.Vector3();
  return rt;
}

function makeSpecialObj(id, x, hp = 10, team = 1) {
  return {
    id,
    kind: 'decoy',
    phase: 'active',
    owner: { team, remote: false },
    team,
    pos: new THREE.Vector3(x, 0, 0),
    hp,
    dead: false,
    collisionRadius: 0.72,
    age: 0,
    dur: 10,
  };
}

function makeSpliceRemoveWorld(destroyed) {
  return (rt, object) => {
    if (!object || object.dead) return;
    object.dead = true;
    const list = rt.system._s3AllSpecialObjects;
    const idx = list.indexOf(object);
    if (idx >= 0) list.splice(idx, 1);
    destroyed.push(object.id);
  };
}

// ============================================================================
// W-1: _s3AllSpecialObjects re-entrant depth-pooled snapshot across all 6 loops
// ============================================================================

test('W-1: specialObjectRadius visits all objects during chain destruction, supports re-entrancy, and releases snapshot on throw', () => {
  const destroyed = [];
  const removeWorld = makeSpliceRemoveWorld(destroyed);
  const objects = [makeSpecialObj('a', 0), makeSpecialObj('b', 0.5), makeSpecialObj('c', 1.0)];
  const system = { _s3AllSpecialObjects: objects };
  const rt = makeRuntime(system);
  const attacker = { team: 0, remote: false };

  let nestedRan = false;
  let specialObjectRadius;
  const specialObjectDamage = (r, _atk, obj, dmg) => {
    obj.hp -= dmg;
    if (obj.hp <= 0) removeWorld(r, obj);
    if (!nestedRan && obj.id === 'a') {
      nestedRan = true;
      // Re-entrant nested call while outer snapshot is active at depth 0
      specialObjectRadius(r, attacker, new THREE.Vector3(0, 0, 0), 5, () => 1, 'nested', false);
    }
    return true;
  };
  specialObjectRadius = compileFn(specialFns.get('specialObjectRadius'), { specialObjectDamage });

  specialObjectRadius(rt, attacker, new THREE.Vector3(0, 0, 0), 5, () => 50, 'test', false);
  assert.deepEqual(destroyed, ['a', 'b', 'c'], 'all 3 objects destroyed without skipping');
  assert.equal(system._s3AllSpecialObjects.length, 0);
  assert.equal(system._s3AllSpecialSnapshots.depth, 0);
  for (const frame of system._s3AllSpecialSnapshots.frames) assert.equal(frame.length, 0);

  // Exception safety: finally block must still clear snapshot and decrement depth
  system._s3AllSpecialObjects = [makeSpecialObj('x', 0)];
  assert.throws(() => {
    specialObjectRadius(rt, attacker, new THREE.Vector3(0, 0, 0), 5, () => {
      throw new Error('boom');
    }, 'test', false);
  }, /boom/);
  assert.equal(system._s3AllSpecialSnapshots.depth, 0);
  for (const frame of system._s3AllSpecialSnapshots.frames) assert.equal(frame.length, 0);
});

test('W-1: hitBeam visits all special objects during chain destruction without skipping', () => {
  const destroyed = [];
  const removeWorld = makeSpliceRemoveWorld(destroyed);
  const objects = [makeSpecialObj('a', 0), makeSpecialObj('b', 0), makeSpecialObj('c', 0)];
  const system = { _s3AllSpecialObjects: objects };
  const rt = makeRuntime(system);
  const attacker = { team: 0, remote: false };

  const start = specialsSource.indexOf('const hitBeamPools=');
  const end = specialsSource.indexOf('function beamTouchesObject', start);
  const hitBeam = vm.runInNewContext(`${specialsSource.slice(start, end)}; hitBeam`, {
    WeakMap,
    Set,
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    colorOf: () => 0xffffff,
    beamTouchesObject: () => true,
    specialObjectDamage: (r, _atk, obj, dmg) => {
      obj.hp -= dmg;
      if (obj.hp <= 0) removeWorld(r, obj);
      return true;
    },
  });

  hitBeam(rt, attacker, {}, new THREE.Vector3(0, 0, -2), new THREE.Vector3(0, 0, 1), 10, 50);
  assert.deepEqual(destroyed, ['a', 'b', 'c']);
  assert.equal(system._s3AllSpecialSnapshots.depth, 0);
  for (const frame of system._s3AllSpecialSnapshots.frames) assert.equal(frame.length, 0);
});

test('W-1: screenDamageObjects visits all special objects during chain destruction without skipping', () => {
  const destroyed = [];
  const removeWorld = makeSpliceRemoveWorld(destroyed);
  const objects = [makeSpecialObj('a', 0), makeSpecialObj('b', 0), makeSpecialObj('c', 0)];
  const system = { _s3AllSpecialObjects: objects };
  const rt = makeRuntime(system);
  const screen = {
    owner: { team: 0, remote: false },
    team: 0,
    age: 2,
    width: 15,
    height: 9,
  };

  const screenDamageObjects = compileFn(specialFns.get('screenDamageObjects'), {
    WeakMap,
    SCREEN_CONTACT_INTERVAL: 1,
    screenObjectContact: (_rt, _sc, _from, _to, obj) => obj.pos.clone(),
    specialObjectDamage: (r, _atk, obj, dmg) => {
      obj.hp -= dmg;
      if (obj.hp <= 0) removeWorld(r, obj);
      return true;
    },
  });

  screenDamageObjects(rt, screen, new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, 1));
  assert.deepEqual(destroyed, ['a', 'b', 'c']);
  assert.equal(system._s3AllSpecialSnapshots.depth, 0);
  for (const frame of system._s3AllSpecialSnapshots.frames) assert.equal(frame.length, 0);
});

test('W-1: inkstrikeDamage (tripleInkstrike) visits all special objects during chain destruction without skipping', () => {
  const destroyed = [];
  const removeWorld = makeSpliceRemoveWorld(destroyed);
  const objects = [makeSpecialObj('a', 0), makeSpecialObj('b', 1), makeSpecialObj('c', 2)];
  const system = { _s3AllSpecialObjects: objects };
  const rt = makeRuntime(system);
  const strike = {
    owner: { team: 0, remote: false },
    team: 0,
    pos: new THREE.Vector3(0, 0, 0),
    currentRadius: 8,
  };

  const inkstrikeDamage = compileFn(specialFns.get('inkstrikeDamage'), {
    specialObjectDamage: (r, _atk, obj, dmg) => {
      obj.hp -= dmg;
      if (obj.hp <= 0) removeWorld(r, obj);
      return true;
    },
  });

  inkstrikeDamage(rt, strike);
  assert.deepEqual(destroyed, ['a', 'b', 'c']);
  assert.equal(system._s3AllSpecialSnapshots.depth, 0);
  for (const frame of system._s3AllSpecialSnapshots.frames) assert.equal(frame.length, 0);
});

test('W-1: updateWaveFront visits all special objects during chain destruction without skipping', () => {
  const destroyed = [];
  const removeWorld = makeSpliceRemoveWorld(destroyed);
  const objects = [makeSpecialObj('a', 2), makeSpecialObj('b', 2), makeSpecialObj('c', 2)];
  const system = { _s3AllSpecialObjects: objects };
  const rt = makeRuntime(system);
  const waveFront = {
    owner: { team: 0, remote: false },
    team: 0,
    pos: new THREE.Vector3(0, 0, 0),
    age: 0.5,
    dur: 2,
    maxRadius: 10,
    maxWaveFrame: 1,
    last: 0,
    seen: new Set(),
  };

  const updateWaveFront = compileFn(specialFns.get('updateWaveFront'), {
    Set,
    FPS: 60,
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    finite: Number.isFinite,
    removeWorld,
    specialObjectDamage: (r, _atk, obj, dmg) => {
      obj.hp -= dmg;
      if (obj.hp <= 0) removeWorld(r, obj);
      return true;
    },
  });

  updateWaveFront(rt, waveFront);
  assert.deepEqual(destroyed, ['a', 'b', 'c']);
  assert.equal(system._s3AllSpecialSnapshots.depth, 0);
  for (const frame of system._s3AllSpecialSnapshots.frames) assert.equal(frame.length, 0);
});

test('W-1: updateWorld does not double-tick or skip when an object destroys an earlier object in _s3AllSpecialObjects', () => {
  const destroyed = [];
  const removeWorld = makeSpliceRemoveWorld(destroyed);
  const ticked = [];
  const objA = { kind: 'waveFront', id: 'A', age: 0, dur: 10, dead: false };
  const objB = { kind: 'waveFront', id: 'B', age: 0, dur: 10, dead: false };
  const objC = { kind: 'waveFront', id: 'C', age: 0, dur: 10, dead: false };
  const deadPre = { kind: 'waveFront', id: 'DEAD', age: 0, dur: 10, dead: true };
  const system = { _s3AllSpecialObjects: [objA, deadPre, objB, null, objC] };
  const rt = makeRuntime(system);

  const updateWorld = compileFn(specialFns.get('updateWorld'), {
    removeWorld,
    updateWaveFront: (r, o) => {
      ticked.push(o.id);
      if (o.id === 'C') {
        // C destroys A (earlier in the array) -> splices index 0
        removeWorld(r, objA);
      }
    },
  });

  updateWorld(rt, 1 / 60);
  // Snapshot is iterated backward: C ticks (destroys A), B ticks once, A is skipped because dead
  assert.deepEqual(ticked, ['C', 'B'], 'B must be ticked exactly once and dead A must be skipped');
  assert.deepEqual(destroyed, ['A']);
  assert.deepEqual(system._s3AllSpecialObjects.map(o => o.id), ['B', 'C']);
  assert.equal(system._s3AllSpecialSnapshots.depth, 0);
  for (const frame of system._s3AllSpecialSnapshots.frames) assert.equal(frame.length, 0);
});

// ============================================================================
// W-2: all-subs.mjs damageSubObjectsInRadius re-entrant snapshot pool
// ============================================================================

test('W-2: damageSubObjectsInRadius destroys all targets without skipping and supports re-entrancy & exception cleanup', () => {
  const destroyed = [];
  const makeSub = (id, x) => ({
    id,
    subId: 'beakon',
    phase: 'deployed',
    team: 1,
    dead: false,
    hp: 50,
    pos: new THREE.Vector3(x, 0, 0),
  });
  const list = [makeSub('s1', 0), makeSub('s2', 0.5), makeSub('s3', 1.0)];
  const projectiles = { _s3SubObjects: list };
  const api = { THREE, G: { physics: null } };
  const attacker = { team: 0 };

  let nestedRan = false;
  let damageSubObjectsInRadius;
  const damageCustomObject = (_api, _src, target, _pt, dmg) => {
    target.hp -= dmg;
    if (target.hp <= 0 && !target.dead) {
      target.dead = true;
      const idx = projectiles._s3SubObjects.indexOf(target);
      if (idx >= 0) projectiles._s3SubObjects.splice(idx, 1);
      destroyed.push(target.id);
    }
    if (!nestedRan && target.id === 's1') {
      nestedRan = true;
      damageSubObjectsInRadius(api, projectiles, attacker, new THREE.Vector3(0, 0, 0), 5, () => 1, 'nested', false);
    }
  };

  damageSubObjectsInRadius = compileFn(subFns.get('damageSubObjectsInRadius'), {
    entityList: p => p._s3SubObjects,
    syncObjectAttachment: () => {},
    isSubObjectBlastTarget: () => true,
    subObjectBlastPoint: (_api, target) => target.pos.clone(),
    damageCustomObject,
  });

  damageSubObjectsInRadius(api, projectiles, attacker, new THREE.Vector3(0, 0, 0), 5, () => 100, 'bomb', false);
  assert.deepEqual(destroyed, ['s1', 's2', 's3']);
  assert.equal(projectiles._s3SubObjects.length, 0);
  assert.equal(projectiles._s3SubSnapshots.depth, 0);
  for (const frame of projectiles._s3SubSnapshots.frames) assert.equal(frame.length, 0);

  // Exception cleanup check
  projectiles._s3SubObjects = [makeSub('s4', 0)];
  assert.throws(() => {
    damageSubObjectsInRadius(api, projectiles, attacker, new THREE.Vector3(0, 0, 0), 5, () => {
      throw new Error('sub-boom');
    }, 'bomb', false);
  }, /sub-boom/);
  assert.equal(projectiles._s3SubSnapshots.depth, 0);
  for (const frame of projectiles._s3SubSnapshots.frames) assert.equal(frame.length, 0);
});

// ============================================================================
// W-3: Projectiles.prototype._new WeakSet selective cleanup
// ============================================================================

test('W-3: Projectiles.prototype._new skips 37-field scan on untagged projectiles and cleans all 37 fields on tagged ones', () => {
  const fieldsMatch = specialsSource.match(/const SPECIAL_ROUND_FIELDS = Object\.freeze\((\[[\s\S]*?\])\);/);
  assert.ok(fieldsMatch, 'SPECIAL_ROUND_FIELDS definition found');
  const SPECIAL_ROUND_FIELDS = vm.runInNewContext(fieldsMatch[1]);
  assert.equal(SPECIAL_ROUND_FIELDS.length, 37);

  let hasChecks = 0;
  const pool = [];
  function makeTrackedProjectile() {
    const raw = {
      pos: new THREE.Vector3(),
      prev: new THREE.Vector3(),
      start: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    };
    return new Proxy(raw, {
      has(target, prop) {
        hasChecks++;
        return prop in target;
      },
    });
  }

  class Projectiles {
    constructor() {
      this.list = [];
      this.pool = pool;
    }
    _new() {
      return pool.pop() || makeTrackedProjectile();
    }
    _push(p) {
      this.list.push(p);
    }
    update() {}
    clear() {
      this.list.length = 0;
    }
    ghostProjectile(actor, event) {
      const p = this._new();
      p.ghost = true;
      p.wid = event.wid;
      p.type = event.type;
      p.owner = actor;
      this.list.push(p);
      return p;
    }
  }
  class Actor {
    damage() {}
    update() {}
  }
  class WeaponRunner {
    update() {}
    reset() {}
  }

  const G = { actors: [], time: 0, projectiles: null };
  const api = { THREE, G, Projectiles, Actor, WeaponRunner, SPECIALS: {} };
  installAllSpecials(api);

  const sys = new Projectiles();
  G.projectiles = sys;

  // 1. Fresh untagged ordinary projectile -> 0 `in` checks
  hasChecks = 0;
  const ordinary = sys._new();
  assert.equal(hasChecks, 0, 'untagged fresh projectile must incur 0 SPECIAL_ROUND_FIELDS checks');

  // 2. Recycled untagged ordinary projectile -> 0 `in` checks
  pool.push(ordinary);
  hasChecks = 0;
  const reusedOrdinary = sys._new();
  assert.equal(reusedOrdinary, ordinary);
  assert.equal(hasChecks, 0, 'untagged recycled projectile must incur 0 SPECIAL_ROUND_FIELDS checks');

  // 3. Tagged special projectile via ghostProjectile('crabTank') -> tagged, all 31 fields cleaned on reuse
  pool.push(ordinary);
  const ghostActor = { team: 1, remote: true, weapon: { special: 'crabTank' } };
  sys.ghostProjectile(ghostActor, { wid: 'crabTank', type: 'shot' });
  const tagged = sys.list.at(-1);
  assert.equal(tagged, ordinary);
  assert.equal(tagged.s3AllSpecial, 'crabTank');
  // Populate all 31 fields to verify every single one is deleted on recycle
  for (const key of SPECIAL_ROUND_FIELDS) tagged[key] = 'dirty';

  pool.push(tagged);
  hasChecks = 0;
  const cleaned = sys._new();
  assert.equal(cleaned, tagged);
  assert.equal(hasChecks, 37, 'tagged projectile must run full 37-field cleanup');
  for (const key of SPECIAL_ROUND_FIELDS) {
    assert.equal(Object.hasOwn(cleaned, key), false, `field ${key} must be deleted`);
  }

  // 4. Subsequent reuse after cleanup -> untagged again, 0 `in` checks!
  pool.push(cleaned);
  hasChecks = 0;
  sys._new();
  assert.equal(hasChecks, 0, 'projectile recycled after cleanup must return to 0-cost fast path');
});

// ============================================================================
// W-4: inkjetExhaustFrame early return & activeStep state._stepFrom reuse
// ============================================================================

test('W-4: inkjetExhaustFrame skips object-damage work when all object lists are empty and runs when populated', () => {
  let specialCalls = 0;
  let subCalls = 0;
  let cloneCalls = 0;
  const system = {
    _s3AllSpecialObjects: [],
    _s3SubObjects: [],
    bombs: [],
    s3DamageSpecialObjects: () => { specialCalls++; },
    s3DamageSubObjects: () => { subCalls++; },
  };
  const rt = makeRuntime(system);
  const origClone = rt.v12.clone.bind(rt.v12);
  rt.v12.clone = () => { cloneCalls++; return origClone(); };

  const actor = {
    alive: true,
    remote: false,
    team: 0,
    pos: new THREE.Vector3(0, 3, 0),
    specialActive: { id: 'inkjet' },
    intent: {},
    form: 'kid',
  };

  const inkjetExhaustFrame = compileFn(specialFns.get('inkjetExhaustFrame'), {
    inkjetExhaustDamage: compileFn(specialFns.get('inkjetExhaustDamage')),
    withObjectDamageCause: (_a, cb) => cb(),
  });

  // Case 1: All lists empty -> early return, 0 clones, 0 object-damage calls
  inkjetExhaustFrame(rt, actor);
  assert.equal(cloneCalls, 0);
  assert.equal(specialCalls, 0);
  assert.equal(subCalls, 0);

  // Case 2: Only _s3AllSpecialObjects populated -> only s3DamageSpecialObjects called
  system._s3AllSpecialObjects.push(makeSpecialObj('w', 0));
  inkjetExhaustFrame(rt, actor);
  assert.equal(cloneCalls, 1);
  assert.equal(specialCalls, 1);
  assert.equal(subCalls, 0);

  // Case 3: Native sprinkler/bomb present in bombs -> s3DamageSubObjects called
  system._s3AllSpecialObjects.length = 0;
  system.bombs.push({ type: 'sprinkler' });
  inkjetExhaustFrame(rt, actor);
  assert.equal(cloneCalls, 2);
  assert.equal(specialCalls, 1);
  assert.equal(subCalls, 1);
});

test('W-4: activeStep reuses state._stepFrom across Zipcaster, Reefslider, and Kraken ticks without cloning actor.pos', () => {
  // Verify exact reuse pattern in source for all three specials
  const stepFromMatches = specialsSource.match(/\(state\._stepFrom\|\|=new rt\.api\.THREE\.Vector3\(\)\)\.copy\(actor\.pos\)/g) || [];
  assert.equal(stepFromMatches.length, 3, 'Zipcaster, Reefslider, and Kraken must all reuse state._stepFrom');

  let posClones = 0;
  class TrackedVec3 extends THREE.Vector3 {
    clone() {
      posClones++;
      return new TrackedVec3(this.x, this.y, this.z);
    }
  }

  const actorStates = new WeakMap();
  const activeStep = compileFn(specialFns.get('activeStep'), {
    actorStates,
    FPS: 60,
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    inputEdges: () => ({}),
    syncActiveSpecialGauge: () => {},
    SPECIALS: { zipcaster: {}, reefslider: {}, krakenRoyale: {} },
    krakenHitSweep: () => {},
    paintKrakenDash: () => {},
    krakenDashHits: () => {},
    krakenBodyHits: () => {},
    paintKrakenTrail: () => {},
    emitAction: () => {},
    ZIPCASTER_MAIN_INK_RATE: 1.5,
    paintKrakenMove: () => {},
    krakenDashSweptContact: () => false,
    KRAKEN_MOVEMENT: { dashWallSpeed: 10, dashSpeed: 10, dashNoPaintSpeed: 8, dashTime: 1 },
    zipContactHits: () => {},
    zipImpact: () => {},
    specialPaintParams: () => ({ trailSpanFrames: 60, trailWidth: 1, trailDepthScale: 1 }),
    stampLine: () => {},
    nextSeed: () => 1,
    updateZipcasterArmor: () => {},
    reefsliderRawSpeed: () => 0.3,
    paintReefRut: () => {},
    segmentDistance: () => 999,
    reefImpact: () => {},
    aimDirection: (_rt, _a, out) => out.set(0, 0, 1),
    moveActor: () => {},
    moveCombatSquid: () => {},
    dampForSpecial: () => {},
    endSpecial: () => {},
    paintStamp: () => {},
    damageRadius: () => {},
    specialObjectRadius: () => {},
    runSpecialMain: () => {},
    krakenContactHits: () => {},
    krakenUnpaintableFloor: () => false,
  });

  const rt = makeRuntime({});

  // Zipcaster: 3 ticks of zip phase -> 0 actor.pos.clone() calls, same _stepFrom instance reused
  const zipActor = {
    alive: true,
    remote: false,
    team: 0,
    pos: new TrackedVec3(0, 1, 0),
    vel: new THREE.Vector3(),
    form: 'kid',
    intent: { move: new THREE.Vector3() },
    specialActive: { id: 'zipcaster', t: 0.5, duration: 6 },
    ink: 100,
  };
  const zipState = {
    id: 'zipcaster',
    phase: 'zip',
    zipT: 0,
    zipTarget: new THREE.Vector3(0, 1, 30),
    inkFuel: 100,
    t: 0.5,
    duration: 6,
  };
  actorStates.set(zipActor, zipState);
  posClones = 0;
  activeStep(rt, zipActor, 1 / 60);
  const zipRef = zipState._stepFrom;
  assert.ok(zipRef instanceof THREE.Vector3);
  activeStep(rt, zipActor, 1 / 60);
  activeStep(rt, zipActor, 1 / 60);
  assert.equal(zipState._stepFrom, zipRef, 'Zipcaster must reuse state._stepFrom');
  assert.equal(posClones, 0, 'Zipcaster zip tick must not clone actor.pos');

  // Reefslider: 3 ticks of dash phase -> 0 actor.pos.clone() calls, same _stepFrom instance reused
  const reefActor = {
    alive: true,
    remote: false,
    team: 0,
    pos: new TrackedVec3(0, 0, 0),
    vel: new THREE.Vector3(),
    form: 'kid',
    intent: { move: new THREE.Vector3() },
    specialActive: { id: 'reefslider', phase: 'dash', t: 1.0, duration: 6 },
    invuln: 0,
  };
  const reefState = {
    id: 'reefslider',
    phase: 'dash',
    dashT: 0,
    t: 1.0,
    startup: 0.5,
    duration: 6,
    direction: new THREE.Vector3(0, 0, 1),
    footHits: new Set(),
    travel: 0,
  };
  actorStates.set(reefActor, reefState);
  posClones = 0;
  activeStep(rt, reefActor, 1 / 60);
  const reefRef = reefState._stepFrom;
  assert.ok(reefRef instanceof THREE.Vector3);
  activeStep(rt, reefActor, 1 / 60);
  activeStep(rt, reefActor, 1 / 60);
  assert.equal(reefState._stepFrom, reefRef, 'Reefslider must reuse state._stepFrom');
  assert.equal(posClones, 0, 'Reefslider dash tick must not clone actor.pos');

  // Kraken Royale: 3 ticks of dash phase -> 0 actor.pos.clone() calls, same _stepFrom instance reused
  const krakenActor = {
    alive: true,
    remote: false,
    team: 0,
    pos: new TrackedVec3(0, 0, 0),
    vel: new THREE.Vector3(),
    form: 'squid',
    grounded: true,
    climbing: false,
    intent: { move: new THREE.Vector3() },
    specialActive: { id: 'krakenRoyale', phase: 'dash', t: 2.0, duration: 9 },
  };
  const krakenState = {
    id: 'krakenRoyale',
    phase: 'dash',
    dashT: 0,
    t: 2.0,
    duration: 9,
    direction: new THREE.Vector3(0, 0, 1),
    aimDirection: new THREE.Vector3(0, 0, 1),
    dashDirection: new THREE.Vector3(0, 0, 1),
    dashHits: new Set(),
  };
  actorStates.set(krakenActor, krakenState);
  posClones = 0;
  activeStep(rt, krakenActor, 1 / 60);
  const krakenRef = krakenState._stepFrom;
  assert.ok(krakenRef instanceof THREE.Vector3);
  activeStep(rt, krakenActor, 1 / 60);
  activeStep(rt, krakenActor, 1 / 60);
  assert.equal(krakenState._stepFrom, krakenRef, 'Kraken Royale must reuse state._stepFrom');
  assert.equal(posClones, 0, 'Kraken Royale dash tick must not clone actor.pos');
});
