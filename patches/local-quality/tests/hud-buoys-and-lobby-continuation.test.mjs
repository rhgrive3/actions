import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const readUpstream = (rel) => fs.readFileSync(new URL(`../../../inkwave-public/${rel}`, import.meta.url), 'utf8');

const composedHud = adaptBuildSource('src/ui/hud.js', readUpstream('src/ui/hud.js'));
const composedEnv = adaptBuildSource('src/world/environment.js', readUpstream('src/world/environment.js'));
const composedSession = adaptBuildSource('src/net/session.js', readUpstream('src/net/session.js'));

function sliceMethod(src, startNeedle, endNeedle) {
  const start = src.indexOf(startNeedle);
  assert.ok(start >= 0, `missing start needle: ${startNeedle}`);
  const end = src.indexOf(endNeedle, start);
  assert.ok(end > start, `missing end needle: ${endNeedle}`);
  return src.slice(start, end);
}

test('HU-1 & HU-3: HUD swim tank caches geometry between notifications, refreshes changed layout, skips full-idle SVG/transform with 0-frame wake, and preserves U9 anchor', () => {
  // Verify U9 (audit-fixes-20261122-adapter.mjs:831) anchor compiled cleanly.
  assert.ok(
    composedHud.includes('writeQueueTransform(this.tank, `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`);'),
    'U9 writeQueueTransform replacement must remain intact in composed hud.js',
  );

  const tankMethods = sliceMethod(
    composedHud,
    '  _updTank(f, dt) {',
    '  // ---------------------------------------------------------------- special gauge',
  );

  const observers = [];
  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
    observe(t) { this.targets.push(t); }
    disconnect() { this.targets.length = 0; }
  }
  class FakePath2D {
    moveTo() {} lineTo() {} closePath() {} arcTo() {} roundRect() {}
  }

  let viewportW = 1280, viewportH = 720;
  let touchUi = false;
  let offsetReads = 0;
  let transformWrites = 0;
  let svgPathWrites = 0;
  const tankSize = { w: 18, h: 74, l: 50, t: -38 };
  const classes = new Set();

  const makeEl = () => ({
    attrs: {},
    setAttribute(k, v) {
      this.attrs[k] = v;
      if (k === 'd') svgPathWrites++;
    },
    append(...children) { this.children = children; },
  });

  const fakeDoc = {
    documentElement: { classList: { contains: (c) => c === 'iw-touch-ui' && touchUi } },
    createElementNS: () => makeEl(),
  };

  let curTransform = '';
  const tankEl = {
    classList: {
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        if (c === 'is-swim') {
          if (on) { tankSize.w = 22; tankSize.h = 67; tankSize.l = 36; tankSize.t = -50; }
          else { tankSize.w = 18; tankSize.h = 74; tankSize.l = 50; tankSize.t = -38; }
        }
        return on;
      },
    },
    style: {
      get transform() { return curTransform; },
      set transform(v) { curTransform = v; transformWrites++; },
    },
    get offsetLeft() { offsetReads++; return tankSize.l; },
    get offsetTop() { offsetReads++; return tankSize.t; },
    get offsetWidth() { offsetReads++; return tankSize.w; },
    get offsetHeight() { offsetReads++; return tankSize.h; },
    prepend() {},
  };

  const canvas = {
    width: 0, height: 0,
    // Intentionally differ from tank.offsetWidth/offsetHeight by 2px (padding/border) to verify cvW/cvH source parity.
    get clientWidth() { return tankSize.w - 2; },
    get clientHeight() { return tankSize.h - 2; },
  };
  const noopCtx = new Proxy({}, { get: () => () => {}, set: () => true });

  const localActor = { alive: true, form: 'kid', superJumpState: null, pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, z: 0 } };
  const G = { camera: { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } }, rig: { yaw: 0 } };

  let projX = 0.1, projY = 0.1;
  const ctx = vm.createContext({
    document: fakeDoc,
    G,
    Path2D: FakePath2D,
    ResizeObserver: FakeResizeObserver,
    devicePixelRatio: 1,
    clamp: (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)),
    shade: (s) => s,
    writeQueueTransform: (el, text) => { if (el._qtf !== text) { el._qtf = text; el.style.transform = text; } },
    get innerWidth() { return viewportW; },
    get innerHeight() { return viewportH; },
  });

  const HudClass = vm.runInContext(`(class { ${tankMethods} })`, ctx);
  const hud = new HudClass();
  Object.assign(hud, {
    _L: {},
    _tank: { t: 0, level: 0.5, prevInk: 0.5, slosh: 0, sloshV: 0, wobble: 0, empty: 0, bubbles: [], prevYaw: null, prevVx: 0, prevVz: 0 },
    tank: tankEl,
    tankCanvas: canvas,
    tankCtx: noopCtx,
    _local: () => localActor,
    _project: (_cam, _x, _y, _z, out) => { out.x = projX; out.y = projY; out.z = 0.5; return out; },
  });

  const fireResizeObserver = () => { for (const o of observers) if (o.targets.length) o.cb([]); };

  // Kid form shows the worn tank only: nothing is painted or measured.
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(observers.length, 0);
  assert.equal(offsetReads, 0);

  // First entry into squid form: reads offset* once (4 getters).
  localActor.form = 'squid';
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(offsetReads, 4, 'first swim entry measures tube geometry once');
  assert.equal(observers.length, 1, 'the first squid paint attaches the ResizeObserver');
  const firstGeometry = hud._L.tubeGeo;
  assert.ok(firstGeometry);
  for (let i = 0; i < 10; i++) hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(offsetReads, 4, 'unchanged frames reuse measured geometry');
  assert.equal(hud._L.tubeGeo, firstGeometry);

  // Canvas dimensions alone cannot prove tank offsetLeft/offsetTop unchanged.
  tankSize.l += 7;
  tankSize.t -= 3;
  fireResizeObserver();
  assert.equal(hud._L.tubeGeo, null, 'even a same-size notification invalidates stale position');
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(offsetReads, 8, 'layout is measured once after notification');
  assert.equal(hud._L.tubeGeo.l, tankSize.l);
  assert.equal(hud._L.tubeGeo.t, tankSize.t);

  // Kid/swim transition can change geometry even if it returns to the same dimensions.
  localActor.form = 'kid';
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  fireResizeObserver();
  localActor.form = 'squid';
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(offsetReads, 12, 're-entry after layout notification remeasures once');
  assert.equal(hud._L.tubeGeo.l, tankSize.l);

  tankSize.w = 28; tankSize.h = 84;
  fireResizeObserver();
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(offsetReads, 16);
  assert.equal(hud._L.tubeGeo.w, 28);
  assert.equal(hud._L.tubeGeo.h, 84);
  viewportW = 1440;
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(offsetReads, 20, 'viewport resize remeasures once');
  touchUi = true;
  hud._updTank({ ink: 0.5, subCost: 0.7 }, 1 / 60);
  assert.equal(offsetReads, 24, 'touch UI change remeasures once');

  // HU-3: Full ink idle > 0.6s skips SVG path writes and transform writes.
  hud._L.fullT = 0.65;
  const svgBeforeIdle = svgPathWrites;
  const tfBeforeIdle = transformWrites;
  for (let i = 0; i < 10; i++) {
    projX += 0.02;
    hud._updTank({ ink: 1, subCost: 0.7, inkLow: false }, 1 / 60);
  }
  assert.equal(svgPathWrites, svgBeforeIdle, 'full-hidden swim tank skips SVG path writes');
  assert.equal(transformWrites, tfBeforeIdle, 'full-hidden swim tank skips transform writes');

  // Same-frame wakeup (0-frame delay) when ink drops below 0.995.
  projX += 0.05;
  hud._updTank({ ink: 0.9, subCost: 0.7, inkLow: false }, 1 / 60);
  assert.ok(svgPathWrites > svgBeforeIdle, 'SVG tube updates immediately on first non-full frame');
  assert.ok(transformWrites > tfBeforeIdle, 'tank transform updates immediately on first non-full frame');
});

test('HU-4: Environment._animate caches buoy _waterAmp with bit-exact parity and invalidates on footprint/marina change', () => {
  const waterHeightMethod = sliceMethod(composedEnv, '  waterHeightAt(x, z, t = this.time) {', '  // How lively the water');
  const animateMethod = sliceMethod(composedEnv, '  _animate() {', '  dispose() {');

  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const ctx = vm.createContext({
    WATER_Y: -1.6,
    smooth,
    Math,
    _e: new THREE.Euler(),
    _m4: new THREE.Matrix4(),
    _v: new THREE.Vector3(),
    _q: new THREE.Quaternion(),
    _s: new THREE.Vector3(),
  });
  const EnvClass = vm.runInContext(`(class { ${waterHeightMethod}\n${animateMethod} })`, ctx);

  let waterHeightCalls = 0;
  const env = new EnvClass();
  const origWaterHeightAt = env.waterHeightAt.bind(env);
  env.waterHeightAt = (...args) => { waterHeightCalls++; return origWaterHeightAt(...args); };

  const buoyYs = [];
  env.time = 1.25;
  env.bounds = { minX: -20, maxX: 20, minZ: -30, maxZ: 30 };
  env.footprint = [{ aligned: true, minX: -18, maxX: 18, minZ: -28, maxZ: 28 }];
  env._marinaData = null;
  env.moored = [];
  env.sailboats = [];
  env.sailInst = { instanceMatrix: { array: new Float32Array(0), clearUpdateRanges() {}, addUpdateRange() {}, needsUpdate: false }, setMatrixAt() {} };
  env.gulls = [];
  env.gullInst = { instanceMatrix: { array: new Float32Array(0), clearUpdateRanges() {}, addUpdateRange() {}, needsUpdate: false }, setMatrixAt() {} };
  env.ferris = { rotation: { z: 0 } };
  env.lhBeam = { rotation: { y: 0 } };
  env.buoys = [
    { x: 35, z: 12, s: 0.85, phase: 1.1 },
    { x: -38, z: -6, s: 1.1, phase: 2.3 },
    { x: 62, z: -70, s: 1.1, phase: 0.7 },
  ];
  env.buoyInst = {
    instanceMatrix: { array: new Float32Array(env.buoys.length * 16), clearUpdateRanges() {}, addUpdateRange() {}, needsUpdate: false },
    setMatrixAt(i, m) { buoyYs[i] = m.elements[13]; },
  };

  // Frame 1: computes & caches _waterAmp without calling waterHeightAt; exact bit parity.
  env._animate();
  assert.equal(waterHeightCalls, 0, 'buoys use cached amplitude path instead of calling waterHeightAt');
  for (let i = 0; i < env.buoys.length; i++) {
    const b = env.buoys[i];
    const expected = origWaterHeightAt(b.x, b.z, env.time) + 0.06 * Math.sin(env.time * 1.7 + b.phase);
    assert.ok(Object.is(buoyYs[i], expected), `frame 1 buoy ${i} Y matches waterHeightAt bit-for-bit`);
    assert.ok(Number.isFinite(b._waterAmp));
  }

  // Frame 2: time advances, cached amp stays valid and still matches waterHeightAt bit-for-bit.
  const cachedAmps = env.buoys.map((b) => b._waterAmp);
  env.time = 2.75;
  env._animate();
  assert.equal(waterHeightCalls, 0);
  for (let i = 0; i < env.buoys.length; i++) {
    const b = env.buoys[i];
    assert.equal(b._waterAmp, cachedAmps[i]);
    const expected = origWaterHeightAt(b.x, b.z, env.time) + 0.06 * Math.sin(env.time * 1.7 + b.phase);
    assert.ok(Object.is(buoyYs[i], expected), `frame 2 buoy ${i} Y matches waterHeightAt bit-for-bit`);
  }

  // Switching to marina data invalidates cache and recomputes exact marina amplitude.
  env._marinaData = {
    decks: [{ aligned: true, minX: -25, maxX: 25, minZ: -35, maxZ: 35 }],
    wet: [{ aligned: true, minX: -30, maxX: 30, minZ: -40, maxZ: 40 }],
  };
  env.time = 3.5;
  env._animate();
  for (let i = 0; i < env.buoys.length; i++) {
    const b = env.buoys[i];
    assert.notEqual(b._waterAmp, cachedAmps[i], `buoy ${i} amp recomputed for marina`);
    const expected = origWaterHeightAt(b.x, b.z, env.time) + 0.06 * Math.sin(env.time * 1.7 + b.phase);
    assert.ok(Object.is(buoyYs[i], expected), `marina buoy ${i} Y matches waterHeightAt bit-for-bit`);
  }
});

test('N-2: NetSession.endMatch preserves teamsConfirmed only when continuationReady > 0 and all players have valid teams (0 or 1)', () => {
  const endMatchMethod = sliceMethod(composedSession, '  endMatch() {', '  // ------------------------------------------------------------------ incoming payloads');

  let readySet = new Set();
  const ctx = vm.createContext({
    continuationReadyPlayers: () => readySet,
    sendCriticalControl: (_self, _kind, fn) => { fn?.(); return true; },
    G: {},
    clearTimeout,
  });
  const SessionClass = vm.runInContext(`(class { ${endMatchMethod} })`, ctx);

  function runEndMatch({ players, continuationIds }) {
    readySet = new Set(continuationIds);
    const s = new SessionClass();
    Object.assign(s, {
      isHost: true,
      tr: { lock() {} },
      match: { dispose() {} },
      lobby: { teamsConfirmed: false, players: players.map((p) => ({ ...p })) },
      _goT: null,
      _cancelStartRequest() {},
      _broadcastLobby() { this._broadcasted = true; },
      _setState() {},
      _emit() {},
      _pushLobby() {},
    });
    s.endMatch();
    return s.lobby;
  }

  // 1. Continuation with all players assigned to team 0 or 1 -> teamsConfirmed = true, ready preserved.
  const keepAllAssigned = runEndMatch({
    players: [{ id: 'p1', team: 0, ready: false }, { id: 'p2', team: 1, ready: false }],
    continuationIds: ['p1'],
  });
  assert.equal(keepAllAssigned.teamsConfirmed, true);
  assert.deepEqual(keepAllAssigned.players.map((p) => p.ready), [true, false]);

  // 2. Normal return (no continuationReady) -> teamsConfirmed = false.
  const noKeep = runEndMatch({
    players: [{ id: 'p1', team: 0, ready: true }, { id: 'p2', team: 1, ready: true }],
    continuationIds: [],
  });
  assert.equal(noKeep.teamsConfirmed, false);
  assert.deepEqual(noKeep.players.map((p) => p.ready), [false, false]);

  // 3. Continuation with an unassigned player (team null / -1) -> teamsConfirmed = false.
  const unassigned = runEndMatch({
    players: [{ id: 'p1', team: 0, ready: false }, { id: 'p2', team: null, ready: false }],
    continuationIds: ['p1'],
  });
  assert.equal(unassigned.teamsConfirmed, false);

  // 4. Empty lobby -> teamsConfirmed = false.
  const emptyLobby = runEndMatch({ players: [], continuationIds: ['p1'] });
  assert.equal(emptyLobby.teamsConfirmed, false);
});
