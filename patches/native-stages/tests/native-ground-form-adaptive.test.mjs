import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Minimal standalone VM loader for native-bot-form.mjs and native-combat-support.mjs
// so this regression test does not depend on unrelated runtime adapters.
const REPO = path.resolve(new URL('../../..', import.meta.url).pathname);

async function loadModules() {
  const threeMod = await import(pathToFileURL(path.join(REPO, 'inkwave-public/vendor/three/build/three.module.js')).href);
  const configMod = await import(pathToFileURL(path.join(REPO, 'inkwave-public/src/config.js')).href);
  const PLAYER = {
    ...configMod.PLAYER,
    s3TerrainDistanceScale: 1,
    s3HumanoidTerrainRadiusRaw: 0.35,
    s3SwimTerrainRadiusRaw: 0.675,
  };
  class Hit {
    constructor() { this.hit = false; this.triangle = -1; this.block = -1; this.dist = Infinity; this.point = new threeMod.Vector3(); this.normal = new threeMod.Vector3(0, 1, 0); }
  }
  class GroundHit {
    constructor() { this.hit = false; this.block = -1; this.y = -Infinity; this.normal = new threeMod.Vector3(0, 1, 0); }
  }
  const ctx = vm.createContext({ Math, Number, Object, Float64Array, WeakMap, Map, Set, Array, console });
  const cache = new Map();

  async function synth(key, exports) {
    if (cache.has(key)) return cache.get(key);
    const mod = new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [k, v] of Object.entries(exports)) this.setExport(k, v);
    }, { context: ctx, identifier: key });
    cache.set(key, mod);
    return mod;
  }

  async function loadFile(absPath) {
    if (cache.has(absPath)) return cache.get(absPath);
    const code = fs.readFileSync(absPath, 'utf8');
    const mod = new vm.SourceTextModule(code, { context: ctx, identifier: absPath });
    cache.set(absPath, mod);
    return mod;
  }

  const linker = async (specifier, referencingModule) => {
    if (specifier === 'three') return synth('three', threeMod);
    if (specifier.endsWith('src/config.js')) return synth('config', { ...configMod, PLAYER });
    if (specifier.endsWith('src/game/physics.js')) return synth('physics', { Hit, GroundHit });
    if (specifier === './native-drop.mjs') {
      return synth('native-drop', {
        nativeDropClearance: (L) => ({
          clear: (from, to, r, lift, height, skipGrates) => L._clear(from, to, r, lift, height, skipGrates),
        }),
      });
    }
    if (specifier === './native-ranked-boarding.mjs') {
      return synth('native-ranked-boarding', { nativeTowerRider: () => false });
    }
    return loadFile(path.resolve(path.dirname(referencingModule.identifier), specifier));
  };

  const botFormMod = await loadFile(path.join(REPO, 'patches/native-stages/runtime/native-bot-form.mjs'));
  await botFormMod.link(linker);
  await botFormMod.evaluate();

  const combatMod = await loadFile(path.join(REPO, 'patches/native-stages/runtime/native-combat-support.mjs'));
  await combatMod.link(linker);
  await combatMod.evaluate();

  return {
    THREE: threeMod,
    PLAYER,
    Hit,
    GroundHit,
    nativeSourceGroundedForm: botFormMod.namespace.nativeSourceGroundedForm,
    nativeCombatWet: combatMod.namespace.nativeCombatWet,
  };
}

const mods = await loadModules();
const { THREE, PLAYER, nativeSourceGroundedForm, nativeCombatWet } = mods;

function makeDeckPhysics(L, surfaceFn) {
  let probeCalls = 0, rayCalls = 0;
  class MockPhysics {
    constructor(level) { this.level = level; }
    groundProbe(x, y, z, up, down, foot, out, squid) {
      probeCalls++;
      const s = surfaceFn(x, y, z, up, down, foot, squid);
      if (!s) { out.hit = false; out.block = -1; out.y = -Infinity; out.normal.set(0, 1, 0); return out; }
      out.hit = true; out.block = s.block ?? 0; out.y = s.y;
      out.normal.set(s.nx ?? 0, s.ny ?? 1, s.nz ?? 0);
      return out;
    }
    raycast(origin, dir, dist, out) {
      rayCalls++;
      const s = surfaceFn(origin.x, origin.y, origin.z, 0.35, dist, 0.24, false);
      if (!s) { out.hit = false; out.triangle = -1; out.block = -1; return out; }
      out.hit = true; out.triangle = 0; out.block = s.block ?? 0;
      out.point.set(origin.x, s.y, origin.z);
      out.normal.set(s.nx ?? 0, s.ny ?? 1, s.nz ?? 0);
      return out;
    }
  }
  const P = new MockPhysics(L);
  return {
    P,
    stats: () => ({ probeCalls, rayCalls }),
    reset: () => { probeCalls = 0; rayCalls = 0; },
  };
}

function makeBaseLevel(clearFn = () => true) {
  return {
    native: true,
    collisionRevision: 1,
    staticBlockCount: 1,
    blocks: [{ solid: true }],
    triangleWorld: { hasCanonicalRay: () => true },
    _clear: clearFn,
  };
}

function makeActor(pos, form = 'humanoid') {
  return {
    alive: true, grounded: true, climbing: false, specialActive: false, superJumpState: null,
    form, pos: new THREE.Vector3(...pos), vel: new THREE.Vector3(6, 0, 0),
    ground: { hit: true, block: 0, normal: new THREE.Vector3(0, 1, 0), y: pos[1] },
    s3: { squidSpawn: null },
    intent: { squid: true, jump: false, sub: false, special: false, throw: false, move: new THREE.Vector3(1, 0, 0) },
  };
}

test('nativeCombatWet: flat deck safe, cliff edge rejected, steep ramp safe via adaptive refinement', () => {
  // Deck for x <= 2 at y=6; after x=2 drops to y=0 (lower hull).
  const L = makeBaseLevel();
  const { P, stats, reset } = makeDeckPhysics(L, (x, y) => {
    if (x <= 2 && Math.abs(y - 6) <= PLAYER.stepDown) return { y: 6, ny: 1, block: 0 };
    if (Math.abs(y - 0) <= PLAYER.stepDown) return { y: 0, ny: 1, block: 0 };
    return null;
  });
  const G = { level: L, physics: P };
  const a = makeActor([0, 6, 0]);
  const brain = { a, mode: 'fight', _nativeCombatEdgeProbe: { active: false, ready: false } };

  // Flat safe check uses coarse 0.48m step
  reset();
  assert.equal(nativeCombatWet(brain, G, 1.96, 0, 6), false);
  assert.equal(stats().probeCalls, 6, '0.48m coarse step: 1 start + 5 steps for 1.96m');

  // Cliff edge immediately rejected without unnecessary steep-slope refinement
  reset();
  assert.equal(nativeCombatWet(brain, G, 2.6, 0, 6), true);

  // Steep 43.5 deg descending ramp (slope = 0.95): coarse 0.48m drops 0.456m > stepDown(0.45m)
  // Adaptive refinement subdivides to footRadius(0.24m) and stays legal!
  const slope = 0.95, nLen = Math.hypot(slope, 1);
  const rampPhys = makeDeckPhysics(L, (x, y) => {
    const sy = 6 - Math.max(0, x) * slope;
    if (Math.abs(y - sy) <= PLAYER.stepDown + 1e-6) return { y: sy, nx: slope / nLen, ny: 1 / nLen, block: 0 };
    return null;
  });
  const aRamp = makeActor([0, 6, 0]);
  const bRamp = { a: aRamp, mode: 'fight', _nativeCombatEdgeProbe: { active: false, ready: false } };
  assert.equal(nativeCombatWet(bRamp, { level: L, physics: rampPhys.P }, 2.0, 0, 6), false, 'continuous 43.5deg ramp remains legal');
  assert.ok(rampPhys.stats().probeCalls > 6, 'steep ramp triggers adaptive refinement beyond coarse step count');
});

test('nativeCombatWet: intra-_edgeGuard same-direction resume skips overlapping 0..0.45m span and invalidates on move', () => {
  const L = makeBaseLevel();
  const { P, stats, reset } = makeDeckPhysics(L, (x, y) => (Math.abs(y - 6) <= PLAYER.stepDown ? { y: 6, ny: 1, block: 0 } : null));
  const G = { level: L, physics: P };
  const a = makeActor([0, 6, 0]);
  const cache = { active: true, ready: false };
  const brain = { a, mode: 'fight', _nativeCombatEdgeProbe: cache };

  reset();
  assert.equal(nativeCombatWet(brain, G, 0.45, 0, 6), false);
  const firstCalls = stats().probeCalls;
  assert.equal(firstCalls, 2); // start (0) + 0.45m

  // Same direction lookahead resumes from 0.45m instead of re-probing 0..0.45m
  reset();
  assert.equal(nativeCombatWet(brain, G, 1.96, 0, 6), false);
  const resumedCalls = stats().probeCalls;
  assert.equal(resumedCalls, 4, 'resumed 0.45m..1.96m (1.51m) takes 4 coarse probes instead of 5');

  // Moving the actor invalidates sameScope and resets lastDist
  a.pos.x += 0.01;
  reset();
  assert.equal(nativeCombatWet(brain, G, 1.96, 0, 6), false);
  assert.equal(stats().probeCalls, 6, 'moved actor re-probes start and full span');
});

test('nativeCombatWet: preserves grate rules and non-combat delegation', () => {
  const L = makeBaseLevel();
  const { P } = makeDeckPhysics(L, (x, y, z, up, down, foot, squid) => (squid ? null : { y: 6, ny: 1, block: 0 }));
  const G = { level: L, physics: P };
  const a = makeActor([0, 6, 0], 'humanoid');
  const brain = { a, mode: 'fight' };
  assert.equal(nativeCombatWet(brain, G, 1.0, 0, 6), false);
  a.form = 'squid';
  assert.equal(nativeCombatWet(brain, G, 1.0, 0, 6), true);
  brain.mode = 'paint';
  assert.equal(nativeCombatWet(brain, G, 1.0, 0, 6), null);
});

test('nativeSourceGroundedForm: flat fast-path, narrow curb switching, and quantized spatial cache', () => {
  let sqBlocked = false, kidBlocked = false;
  const L = makeBaseLevel((from, to, r, lift, height, skipGrates) => (skipGrates ? !sqBlocked : !kidBlocked));
  const { P, stats, reset } = makeDeckPhysics(L, () => ({ y: 6, ny: 1, block: 0 }));
  const node = { id: 1, x: 1.5, y: 6, z: 0, nb: [] };
  const fromNode = { id: 0, x: 0, y: 6, z: 0, nb: [{ to: 1, type: 'walk' }] };
  const G = { level: L, physics: P, nav: { nodes: [fromNode, node], step: 1 } };
  const a = makeActor([0, 6, 0], 'squid');
  const brain = { a, path: [0, 1], pi: 1 };

  // 1) Open flat deck: flat fast-path uses 1 midpoint groundProbe + 1 raycast for node
  reset();
  assert.equal(nativeSourceGroundedForm(brain, G), false);
  assert.equal(a.intent.squid, true);
  assert.equal(stats().probeCalls, 1, 'flat fast-path checks only midpoint groundProbe');
  assert.equal(stats().rayCalls, 1);

  // 2) Micro-movement inside 0.08m XZ quantization bucket hits cache (0 probes, 0 rays)
  a.pos.x = 0.03;
  reset();
  assert.equal(nativeSourceGroundedForm(brain, G), false);
  assert.equal(stats().probeCalls, 0, 'quantized cache hits on 0.03m micro-move');
  assert.equal(stats().rayCalls, 0);

  // 3) Movement outside quantization bucket recomputes; narrow curb switches to kid
  sqBlocked = true; kidBlocked = false;
  a.pos.x = 0.12;
  reset();
  assert.equal(nativeSourceGroundedForm(brain, G), true);
  assert.equal(a.intent.squid, false);
  assert.equal(stats().probeCalls, 2, 'squid and kid each probe midpoint independently for stepUp/grate safety');

  // 4) Collision revision bump invalidates cache cleanly
  a.intent.squid = true;
  sqBlocked = false;
  L.collisionRevision++;
  reset();
  assert.equal(nativeSourceGroundedForm(brain, G), false);
  assert.equal(a.intent.squid, true);
  assert.ok(stats().probeCalls >= 1);

  // 5) Non-canonical dynamic block state bypasses cache
  L.blocks.push({ solid: true });
  reset();
  assert.equal(nativeSourceGroundedForm(brain, G), false);
  assert.ok(stats().probeCalls >= 1);
  reset();
  assert.equal(nativeSourceGroundedForm(brain, G), false);
  assert.ok(stats().probeCalls >= 1, 'dynamic blocks bypass memo cache');
});

test('平らな踏み面から2段下るときは足の中間位置で接地を再確認する', () => {
  for (const drop of [0.30, 0.60]) {
    const L = makeBaseLevel();
    const {P} = makeDeckPhysics(L, (x,y,z,up,down,radius) => {
      const rear = x - radius;
      const floor = 6 - (rear <= -0.1 ? 0 : rear <= 0.15 ? drop : 2*drop);
      return y - floor <= down ? {y:floor,ny:1} : null;
    });
    for (const mode of ['fight','retreat']) {
      const brain = {mode,a:makeActor([0,6,0])};
      assert.equal(nativeCombatWet(brain,{level:L,physics:P},0.45,0,6),drop>PLAYER.stepDown);
    }
  }
});
