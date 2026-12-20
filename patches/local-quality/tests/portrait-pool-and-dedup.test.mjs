import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { installPortraitWork } from '../portrait-work.mjs';
import { compileForTarget, holdResultsUntilLinked, resultsHeld } from '../showcase-shader-warm.mjs';

const rawShowcase = fs.readFileSync(new URL('../../../inkwave-public/src/game/showcase.js', import.meta.url), 'utf8');
const composedShowcase = adaptBuildSource('src/game/showcase.js', rawShowcase);

function withIdleHarness(fn) {
  const pending = new Map();
  let nextId = 0;
  const oldReq = globalThis.requestIdleCallback;
  const oldCancel = globalThis.cancelIdleCallback;
  globalThis.requestIdleCallback = (cb) => {
    const id = ++nextId;
    pending.set(id, cb);
    return id;
  };
  globalThis.cancelIdleCallback = (id) => {
    pending.delete(id);
  };
  const fire = () => {
    const next = pending.entries().next().value;
    assert.ok(next, 'expected a pending idle callback');
    pending.delete(next[0]);
    next[1]({ didTimeout: false, timeRemaining: () => 5 });
  };
  const drain = async () => {
    while (pending.size) fire();
    await Promise.resolve();
    await Promise.resolve();
  };
  return Promise.resolve()
    .then(() => fn({ pending, fire, drain }))
    .finally(() => {
      if (oldReq === undefined) delete globalThis.requestIdleCallback;
      else globalThis.requestIdleCallback = oldReq;
      if (oldCancel === undefined) delete globalThis.cancelIdleCallback;
      else globalThis.cancelIdleCallback = oldCancel;
    });
}

function buildComposedShowcaseClass(G, copyCanvas) {
  const ast = parse(composedShowcase, { ecmaVersion: 'latest', sourceType: 'module' });
  const classNode = ast.body.find(
    (node) => node.type === 'ExportNamedDeclaration' && node.declaration?.id?.name === 'Showcase',
  ).declaration;
  const methodNames = ['_clear', 'showResults', 'portrait', '_portraitStep', '_warmup'];
  const methods = methodNames.map((name) => {
    const node = classNode.body.body.find((m) => m.key.name === name);
    assert.ok(node, 'expected Showcase method ' + name);
    return composedShowcase.slice(node.start, node.end);
  }).join('\n');

  const protoAssignMatch = composedShowcase.match(
    /Showcase\.prototype\._createPortraitCharacter\s*=\s*function[\s\S]*?\n\};/,
  );
  assert.ok(protoAssignMatch, 'composed showcase.js must define Showcase.prototype._createPortraitCharacter');

  const SLOTS = [
    { x: 0, z: 0, R: 0.7, top: 0.72, yaw: 0 },
    { x: -1.34, z: -0.14, R: 0.63, top: 0.46, yaw: 0.2 },
    { x: 1.34, z: -0.14, R: 0.63, top: 0.46, yaw: -0.2 },
    { x: 2.55, z: -0.36, R: 0.56, top: 0.22, yaw: -0.34 },
  ];
  const OVERLAY = new Set(['loadout', 'locker', 'results']);
  const PEDESTAL = new Set(['loadout', 'locker']);
  const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);

  const Showcase = new Function(
    'THREE', 'G', 'SLOTS', 'CHAR_H', 'OVERLAY', 'PEDESTAL', 'ZERO_M', 'copyCanvas',
    'cachePortrait', 'releasePortrait', 'innerWidth', 'innerHeight', 'holdResultsUntilLinked', 'compileForTarget',
    `class Showcase {\n${methods}\n}\n${protoAssignMatch[0]}\nreturn Showcase;`,
  )(
    THREE, G, SLOTS, 1.62, OVERLAY, PEDESTAL, ZERO_M, copyCanvas,
    (sc, key, cv) => { sc._pcache.set(key, cv); return true; },
    () => {},
    1280, 720, holdResultsUntilLinked, compileForTarget,
  );
  return { Showcase, OVERLAY };
}

function createComposedFixture(G, { renderPortraitImpl, CharacterClass } = {}) {
  const copyCanvas = (src) => ({ ...src, copied: true });
  const { Showcase, OVERLAY } = buildComposedShowcaseClass(G, copyCanvas);
  const calls = {
    charCreated: 0,
    charDisposed: 0,
    prepareReuse: 0,
    resetPortrait: 0,
    updates: 0,
    renderPortrait: 0,
    nativeStep: 0,
  };

  const DefaultCharacter = class MockCharacter {
    static requireWeaponOpponentPalette() { return false; }
    constructor(opts) {
      calls.charCreated++;
      this.opts = opts;
      this.root = new THREE.Group();
    }
    preparePortraitReuse() { calls.prepareReuse++; this._prepared = true; }
    resetPortraitForRequest(req) { calls.resetPortrait++; this._lastReq = req; }
    update() { calls.updates++; }
    setDance() {}
    dispose() { calls.charDisposed++; }
  };

  const nativeStepOrig = Showcase.prototype._portraitStep;
  Showcase.prototype._portraitStep = function wrappedNativeStep() {
    calls.nativeStep++;
    return nativeStepOrig.call(this);
  };
  Showcase.prototype._renderPortrait = function _renderPortrait(req) {
    calls.renderPortrait++;
    if (renderPortraitImpl) return renderPortraitImpl(req);
    return Promise.resolve({ width: req.size || 128, height: req.size || 128, weapon: req.weapon || 'shooter' });
  };
  Showcase.prototype._renderPortraitRun = function _renderPortraitRun(req) {
    return this._renderPortrait(req);
  };
  Showcase.prototype._releasePortraitTargets = function _releasePortraitTargets() {
    this._portraitReleasePending = false;
    return true;
  };
  Showcase.prototype.dispose = function dispose() {};

  installPortraitWork(Showcase, G, copyCanvas, OVERLAY);

  const sc = Object.assign(Object.create(Showcase.prototype), {
    r: {
      compileAsync: () => Promise.resolve(),
      compile: () => {},
    },
    CharacterClass: CharacterClass === undefined ? DefaultCharacter : CharacterClass,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    _presScene: new THREE.Scene(),
    compCam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    mode: 'locker',
    _lastMode: null,
    _out: 0,
    _warmState: null,
    _warmChar: null,
    _portraitCharacter: null,
    _portraitJob: null,
    _portraitTask: null,
    _portraitCacheEpoch: 0,
    _pflight: 0,
    _pq: [],
    _pcache: new Map(),
    chars: [],
    decks: [],
    color: new THREE.Color(0xff8a14),
    _tgt: new THREE.Vector3(),
    _c: new THREE.Color(),
    _c2: new THREE.Color(),
    stageL: { group: new THREE.Group() },
    stageR: {
      group: new THREE.Group(),
      drums: [new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group()],
    },
    fx: { clear() {} },
    confetti: {
      clear() {},
      paper: { visible: false, count: 0 },
      foil: { visible: false, count: 0 },
    },
    sparks: {
      clear() {},
      mesh: { visible: false, count: 0 },
    },
    contact: { count: 0, setMatrixAt() {}, instanceMatrix: {} },
    ui: { next: 99 },
    _anim: () => ({ time: 0 }),
    _profileStyle: () => ({ hair: 0, skin: 1 }),
    _aimLights() {},
    _setColor() {},
    _place() {},
    _renderPortraitSetup() {},
    _buildLoadoutStage() { return this.stageL; },
    _buildResultsStage() { return this.stageR; },
  });

  return { Showcase, sc, calls };
}

test('on-demand portrait pool recovers via _createPortraitCharacter when _clear() destroys _warmChar mid-_warmup()', async () => {
  await withIdleHarness(async ({ drain }) => {
    let resolveCompile;
    const compilePromise = new Promise((res) => { resolveCompile = res; });
    const G = { mode: 'menu', match: null, env: { envMap: null }, game: { mobile: { touch: false } } };
    const { sc, calls } = createComposedFixture(G);
    sc.r.compileAsync = () => compilePromise;

    // Start _warmup(), then immediately interrupt with _clear() before compileAsync resolves.
    sc._warmup();
    assert.equal(sc._warmState, 'busy');
    assert.ok(sc._warmChar, '_warmup created _warmChar');
    assert.equal(calls.charCreated, 1);

    sc._clear();
    assert.equal(sc._warmChar, null, '_clear destroyed _warmChar mid-warmup');
    assert.equal(calls.charDisposed, 1);

    // Finish warmup: _portraitCharacter stays null because _warmChar was cleared.
    resolveCompile();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(sc._warmState, 'done');
    assert.equal(sc._portraitCharacter, null);

    // First portrait request triggers on-demand recovery once via _createPortraitCharacter().
    const delivered = [];
    sc.portrait({ kind: 'bust', size: 128, weapon: 'shooter', style: { hair: 1 } }, (cv) => delivered.push(cv));
    sc._portraitStep();
    assert.ok(sc._portraitCharacter, '_portraitCharacter recovered on demand');
    assert.equal(calls.charCreated, 2);
    assert.equal(calls.prepareReuse, 1);
    assert.equal(calls.nativeStep, 0, 'recovered pool uses staged path instead of native fallback');

    await drain();
    assert.equal(calls.resetPortrait, 1);
    assert.equal(calls.updates, 14);
    assert.equal(calls.renderPortrait, 1);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].copied, true);

    // Second distinct portrait reuses the recovered _portraitCharacter without creating another Character.
    const poolRef = sc._portraitCharacter;
    sc.portrait({ kind: 'bust', size: 128, weapon: 'roller', style: { hair: 2 } }, (cv) => delivered.push(cv));
    sc._portraitStep();
    await drain();
    assert.equal(sc._portraitCharacter, poolRef);
    assert.equal(calls.charCreated, 2, 'no extra Character constructed after pool recovery');
    assert.equal(calls.renderPortrait, 2);
    assert.equal(delivered.length, 2);
  });
});

test('mock without CharacterClass returns null from _createPortraitCharacter and safely falls back to nativePortraitStep', () => {
  const G = { mode: 'menu', match: null, game: { mobile: { touch: false } } };
  const { sc, calls } = createComposedFixture(G, { CharacterClass: null });
  sc._warmState = 'done';
  sc._portraitCharacter = null;

  assert.equal(sc._createPortraitCharacter(), null);
  sc._pq.push({ key: 'fallback-key', req: { kind: 'head', size: 96 }, cbs: [() => {}] });
  sc._portraitStep();
  assert.equal(sc._portraitCharacter, null);
  assert.equal(calls.nativeStep, 1, 'falls back cleanly to nativePortraitStep when CharacterClass is absent');
});

test('portrait() merges duplicate requests during _portraitJob and in-flight readback, and cancel() unsubscribes accurately', async () => {
  await withIdleHarness(async ({ fire, drain }) => {
    let resolveRead;
    const G = { mode: 'menu', match: null, game: { mobile: { touch: false } } };
    const { sc, calls } = createComposedFixture(G, {
      renderPortraitImpl: (req) => new Promise((res) => {
        resolveRead = () => res({ width: req.size || 128, height: req.size || 128, tag: 'ok' });
      }),
    });
    sc._warmState = 'done';

    const req = { kind: 'head', size: 128, weapon: 'shooter', style: { hair: 3, skin: 2 } };
    const got = [];

    // 1. Enqueue initial request and stage it into _portraitJob.
    sc.portrait(req, (cv) => got.push(['cb1', cv]));
    assert.equal(sc._pq.length, 1);
    sc._portraitStep();
    assert.equal(sc._pq.length, 0);
    assert.ok(sc._portraitJob, 'job moved into _portraitJob');

    // 2. Duplicate requests while _portraitJob is active merge without queueing, and cancel() removes accurately.
    const h2 = sc.portrait(req, (cv) => got.push(['cb2', cv]));
    const h3 = sc.portrait(req, (cv) => got.push(['cb3-canceled', cv]));
    assert.equal(sc._pq.length, 0, 'no duplicate queued while _portraitJob matches key');
    assert.equal(sc._portraitJob.cbs.length, 3);
    h3.cancel();
    assert.equal(sc._portraitJob.cbs.length, 2, 'cancel() removes cb3 from _portraitJob.cbs');

    // 3. Advance prepare + 14 updates + render() to start async readback (_pflight === 1).
    fire(); // prepare
    for (let i = 0; i < 14; i++) fire(); // 14 updates
    fire(); // render -> starts readback
    assert.equal(calls.renderPortrait, 1);
    assert.equal(sc._pflight, 1);
    assert.equal(sc._portraitJob, null);
    assert.ok(sc._portraitInFlight?.size === 1, 'key registered in _portraitInFlight');

    // 4. Duplicate requests while in-flight merge into _portraitInFlight without queueing, and cancel() removes accurately.
    sc.portrait(req, (cv) => got.push(['cb4', cv]));
    const h5 = sc.portrait(req, (cv) => got.push(['cb5-canceled', cv]));
    assert.equal(sc._pq.length, 0, 'no duplicate queued while readback is in flight');
    h5.cancel();

    // Also verify h2 handle still works or remains intact (keep h2 active).
    assert.ok(h2);

    // 5. Resolve readback: _portraitInFlight clears, all non-canceled callbacks receive copies, renderPortrait ran once.
    resolveRead();
    await drain();
    assert.equal(sc._pflight, 0);
    assert.equal(sc._portraitInFlight.size, 0, '_portraitInFlight entry deleted on completion');
    assert.equal(calls.renderPortrait, 1, 'portrait rendered only once across all merged requests');
    assert.deepEqual(got.map(([name]) => name), ['cb1', 'cb2', 'cb4']);
    for (const [, cv] of got) assert.equal(cv.copied, true);
  });
});

test('in-flight readback rejection cleans up _portraitInFlight and delivers null to merged callbacks', async () => {
  await withIdleHarness(async ({ fire, drain }) => {
    let rejectRead;
    const G = { mode: 'menu', match: null, game: { mobile: { touch: false } } };
    const { sc } = createComposedFixture(G, {
      renderPortraitImpl: () => new Promise((_, rej) => { rejectRead = rej; }),
    });
    sc._warmState = 'done';

    const req = { kind: 'face', size: 96, weapon: 'charger', style: { hair: 0 } };
    const got = [];
    sc.portrait(req, (cv) => got.push(cv));
    sc._portraitStep();
    fire();
    for (let i = 0; i < 14; i++) fire();
    fire();
    assert.equal(sc._pflight, 1);
    sc.portrait(req, (cv) => got.push(cv));
    assert.equal(sc._pq.length, 0);

    const oldError = console.error;
    console.error = () => {};
    try {
      rejectRead(new Error('readback failed'));
      await drain();
    } finally {
      console.error = oldError;
    }

    assert.equal(sc._pflight, 0);
    assert.equal(sc._portraitInFlight.size, 0);
    assert.deepEqual(got, [null, null]);
  });
});

test('dequeue re-checks _pcache and skips redundant rendering for already-cached duplicate jobs', async () => {
  await withIdleHarness(async ({ drain }) => {
    const G = { mode: 'menu', match: null, game: { mobile: { touch: false } } };
    const { sc, calls } = createComposedFixture(G);
    sc._warmState = 'done';

    const cachedCanvas = { width: 128, height: 128, fromCache: true };
    sc._pcache.set('dup-key', cachedCanvas);

    const dupDelivered = [];
    const freshDelivered = [];
    sc._pq.push(
      { key: 'dup-key', req: { kind: 'head', size: 128 }, cbs: [(cv) => dupDelivered.push(cv), (cv) => dupDelivered.push(cv)] },
      { key: 'fresh-key', req: { kind: 'bust', size: 96 }, cbs: [(cv) => freshDelivered.push(cv)] },
    );

    sc._portraitStep();
    assert.equal(dupDelivered.length, 2, 'cached duplicate job delivered immediately on dequeue');
    assert.equal(dupDelivered[0].fromCache, true);
    assert.equal(dupDelivered[0].copied, true);
    assert.equal(dupDelivered[1].copied, true);
    assert.equal(sc._portraitJob?.key, 'fresh-key', 'advances directly to the next uncached job');

    await drain();
    assert.equal(calls.renderPortrait, 1, 'only the uncached job was rendered');
    assert.equal(freshDelivered.length, 1);
    assert.equal(freshDelivered[0].width, 96);
  });
});

test('showResults() asynchronously warms hidden characters and instanced FX via compileAsync and synchronously restores visibility/counts', async () => {
  const G = { teamColors: [new THREE.Color(0xff8a14), new THREE.Color(0x2f5bff)] };
  const { sc } = createComposedFixture(G);

  const observed = [];
  const screen = null;
  let current = screen;
  sc.r.getRenderTarget = () => current;
  sc.r.setRenderTarget = (target) => { current = target; };
  sc.r.compileAsync = (scene, camera) => {
    observed.push({
      target: current,
      sceneMatch: scene === sc.scene,
      cameraMatch: camera === sc.camera,
      charVis: sc.chars.map((c) => c.root.visible),
      paper: { visible: sc.confetti.paper.visible, count: sc.confetti.paper.count },
      foil: { visible: sc.confetti.foil.visible, count: sc.confetti.foil.count },
      sparks: { visible: sc.sparks.mesh.visible, count: sc.sparks.mesh.count },
    });
    return Promise.resolve();
  };

  const styles = [
    { weapon: 'shooter', style: { hair: 0 }, name: 'P1' },
    { weapon: 'roller', style: { hair: 1 }, name: 'P2' },
    { weapon: 'charger', style: { hair: 2 }, name: 'P3' },
    { weapon: 'slosher', style: { hair: 3 }, name: 'P4' },
  ];

  // Start with hidden instanced meshes and count === 0.
  sc.confetti.paper.visible = false; sc.confetti.paper.count = 0;
  sc.confetti.foil.visible = true; sc.confetti.foil.count = 0;
  sc.sparks.mesh.visible = false; sc.sparks.mesh.count = 0;

  sc.showResults(0, true, new THREE.Color(0xff8a14), styles);

  assert.equal(observed.length, 1, 'compileAsync invoked once on showResults');
  // Programs are keyed by the render target: render() draws the podium into
  // an HDR target, so the warm-up must compile against a target, not the
  // screen, and leave the caller's target as it was.
  assert.ok(observed[0].target?.isWebGLRenderTarget, 'compiled against a render target');
  assert.equal(observed[0].target.texture.type, THREE.HalfFloatType);
  assert.equal(current, screen, 'previous render target restored');
  assert.ok(resultsHeld(sc), 'podium held while the programs link');
  await Promise.resolve(); await Promise.resolve();
  assert.equal(resultsHeld(sc), false, 'released once compileAsync resolves');
  assert.equal(observed[0].sceneMatch, true);
  assert.equal(observed[0].cameraMatch, true);
  assert.deepEqual(observed[0].charVis, [true, true, true, true], 'all 4 chars temporarily visible during compileAsync');
  assert.deepEqual(observed[0].paper, { visible: true, count: 1 });
  assert.deepEqual(observed[0].foil, { visible: true, count: 1 });
  assert.deepEqual(observed[0].sparks, { visible: true, count: 1 });

  // Synchronously restored in finally immediately after showResults returns.
  assert.deepEqual(sc.chars.map((c) => c.root.visible), [false, false, false, false], 'winner chars restored to hidden');
  assert.equal(sc.confetti.paper.visible, false);
  assert.equal(sc.confetti.paper.count, 0);
  assert.equal(sc.confetti.foil.visible, true);
  assert.equal(sc.confetti.foil.count, 0);
  assert.equal(sc.sparks.mesh.visible, false);
  assert.equal(sc.sparks.mesh.count, 0);

  // Rejection from compileAsync must not produce an UnhandledPromiseRejection.
  let unhandled = null;
  const onUnhandled = (err) => { unhandled = err; };
  process.on('unhandledRejection', onUnhandled);
  try {
    sc.r.compileAsync = () => Promise.reject(new Error('compileAsync rejected'));
    sc.showResults(0, true, new THREE.Color(0xff8a14), styles);
    assert.deepEqual(sc.chars.map((c) => c.root.visible), [false, false, false, false]);
    assert.equal(sc.confetti.paper.count, 0);
    await new Promise((res) => setTimeout(res, 10));
    assert.equal(unhandled, null, 'rejected compileAsync promise is caught cleanly');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }

  // Synchronous throw from compileAsync still restores visibility and count via finally.
  sc.r.compileAsync = () => { throw new Error('sync compile error'); };
  assert.throws(() => sc.showResults(0, true, new THREE.Color(0xff8a14), styles), /sync compile error/);
  assert.deepEqual(sc.chars.map((c) => c.root.visible), [false, false, false, false]);
  assert.equal(sc.confetti.paper.visible, false);
  assert.equal(sc.confetti.paper.count, 0);
  assert.equal(sc.sparks.mesh.visible, false);
  assert.equal(sc.sparks.mesh.count, 0);
});
