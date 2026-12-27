import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { LayoutSample } from '../../local-quality/layout-sample.mjs';
import { installGyroQuality } from '../../local-quality/gyro.mjs';
import { padHasStickActivity, releaseCenteredPadAxes } from '../../local-quality/platform-input.mjs';

const readUpstream = (rel) =>
  fs.readFileSync(new URL(`../../../inkwave-public/${rel}`, import.meta.url), 'utf8');

test('IN-1: MobileInput._safe passes strict 5 args with observeDocument:false so sibling HUD mutations do not dirty safe-area probe', () => {
  const composed = adaptBuildSource('src/core/mobile.js', readUpstream('src/core/mobile.js'));
  const a = composed.indexOf('  _safe() {');
  const b = composed.indexOf('\n  setColor(', a);
  assert.ok(a > 0 && b > a, '_safe method found in composed mobile.js');

  const observeCalls = [];
  const ctorArgs = [];
  const listeners = new Map();
  let docGetAnimationsCalls = 0;
  let rootGetAnimationsCalls = 0;
  let reads = 0;

  const docEl = {
    getAnimations() {
      docGetAnimationsCalls++;
      return [];
    },
  };
  const body = { parentElement: docEl };
  const root = {
    parentElement: body,
    isConnected: true,
    ownerDocument: { documentElement: docEl },
    contains: (node) => node?.inRoot === true,
    getAnimations() {
      rootGetAnimationsCalls++;
      return [];
    },
  };
  const probe = {
    getBoundingClientRect() {
      reads++;
      return { left: 12, right: 788, top: 8, bottom: 592 };
    },
  };

  const observers = [];
  const env = {
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 2,
    addEventListener(n, fn) { listeners.set(n, fn); },
    removeEventListener(n, fn) { if (listeners.get(n) === fn) listeners.delete(n); },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.records = []; observers.push(this); }
      observe(target, opts) { observeCalls.push({ target, opts }); }
      takeRecords() { return this.records.splice(0); }
      disconnect() { this.dead = true; }
    },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() {}
      disconnect() { this.dead = true; }
    },
  };

  class CaptureLayoutSample extends LayoutSample {
    constructor(...args) {
      ctorArgs.push(args);
      super(args[0], args[1], env, args[3], args[4]);
    }
  }

  const safe = vm.runInNewContext('({' + composed.slice(a, b) + '})', {
    LayoutSample: CaptureLayoutSample,
    innerWidth: 800,
    innerHeight: 600,
  })._safe;

  const mobile = { root, _probe: probe };
  const box1 = safe.call(mobile);
  assert.deepEqual({ ...box1 }, { l: 12, r: 12, t: 8, b: 8 });
  assert.equal(ctorArgs.length, 1);
  assert.equal(ctorArgs[0].length, 5, 'strict 5-arg LayoutSample construction');
  assert.deepEqual({ ...ctorArgs[0][4] }, { observeDocument: false });
  assert.equal(mobile._queueSafeLayout.observeDocument, false);

  // documentElement must only be observed with subtree:false (never subtree:true)
  const docObs = observeCalls.find((c) => c.target === docEl);
  assert.ok(docObs, 'ancestor documentElement observed for attribute changes');
  assert.equal(docObs.opts.subtree, false);
  assert.equal(docObs.opts.attributes, true);

  // Repeated calls stay cached and never query documentElement.getAnimations
  for (let i = 0; i < 10; i++) safe.call(mobile);
  assert.equal(reads, 1);
  assert.equal(docGetAnimationsCalls, 0);
  assert.ok(rootGetAnimationsCalls > 0);

  mobile._queueSafeLayout.dispose();
});

test('IN-2: updatePadMapSelection calls setTurfMap(false) on pad super-jump confirmation so mobile.mapOpen does not stick true', () => {
  const composed = adaptBuildSource('src/game/player.js', readUpstream('src/game/player.js'));
  const startSet = composed.indexOf('  setTurfMap(open,');
  const endSet = composed.indexOf('\n  updateMapInput()', startSet);
  const startPad = composed.indexOf('  updatePadMapSelection(standardPad) {');
  const endPad = composed.indexOf('\n  // One camera-reset owner:', startPad);
  assert.ok(startSet > 0 && endSet > startSet && startPad > 0 && endPad > startPad);

  const ally = { team: 0, alive: true, superJumpState: null };
  const selfActor = { team: 0, alive: true };
  let mobileMapState = true;
  const mobile = {
    mapOpen: true,
    _mapOwner: 'touch',
    setMap(open) {
      mobileMapState = !!open;
      this.mapOpen = !!open;
    },
  };

  const sandbox = {
    G: {
      actors: [selfActor, ally],
      bigBubblerJumpTargets: () => [],
      level: { spawnPads: [null, null] },
    },
    hasCommittedSuperJumpDestination: () => false,
  };
  const proto = vm.runInNewContext(
    '({' + composed.slice(startSet, endSet) + ',\n' + composed.slice(startPad, endPad) + '})',
    sandbox
  );

  let jumpRequests = 0;
  let cancelTakeovers = 0;
  const controller = Object.assign(Object.create(proto), {
    a: selfActor,
    input: {
      mobile,
      navigationDevice: 'pad',
      padPressed: new Set([14, 1]), // D-pad left selects ally[0], A confirms
      padButton: () => false,
    },
    mapHeld: true,
    padMapOpen: true,
    pendingRespawnJump: null,
    padJumpTarget: null,
    padJumpIndex: -1,
    cancelForMapTakeover() { cancelTakeovers++; },
    canRequestMapJump() { return true; },
    requestMapJump(dest) {
      assert.equal(dest, ally);
      jumpRequests++;
      return true;
    },
  });

  controller.updatePadMapSelection(true);
  assert.equal(jumpRequests, 1);
  assert.equal(controller.mapHeld, false);
  assert.equal(controller.padMapOpen, false);
  assert.equal(controller.padJumpTarget, null);
  assert.equal(controller.padJumpIndex, -1);
  assert.equal(mobileMapState, false, 'mobile.setMap(false) must be called');
  assert.equal(mobile.mapOpen, false);
  assert.equal(mobile._mapOwner, null);
  assert.equal(cancelTakeovers, 1);
});

test('IN-3: pollPad evaluates _liveTouchContact once and blocks padPressed/padMenuPressed while touch contact is active', () => {
  const composed = adaptBuildSource('src/core/input.js', readUpstream('src/core/input.js'));
  const helpersStart = composed.indexOf('const INKWAVE_JOYCON_BUTTON_COUNT');
  const helpersEnd = composed.indexOf('export class Input {', helpersStart);
  const select = composed.indexOf('  selectGamepad(pads, previous = this.pad) {', helpersEnd);
  const start = composed.indexOf('  pollPad() {', select);
  const end = composed.indexOf('\n  consumePadMenuButton(', start);
  assert.ok(helpersStart >= 0 && helpersEnd > helpersStart && select > helpersEnd && start > select && end > start);

  let padButtons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  let padAxes = [0, 0, 0, 0];
  const pad = { connected: true, index: 0, id: 'Standard Gamepad', mapping: 'standard', buttons: padButtons, axes: padAxes };

  const rawPad = { ...pad, index: 1, id: 'Non-standard Gamepad', mapping: '' };
  const sandbox = {
    navigator: { getGamepads: () => [rawPad, pad] },
    padHasStickActivity,
    releaseCenteredPadAxes,
  };
  // Keep the actual selector and its Joy-Con helpers in the same realm as
  // pollPad; supplying a fake selector would hide a handoff regression.
  const { selectGamepad, pollPad } = vm.runInNewContext(
    composed.slice(helpersStart, helpersEnd) +
      '({' + composed.slice(select, start).trimEnd() + ',\n' + composed.slice(start, end) + '})',
    sandbox,
  );

  let touchContactChecks = 0;
  let liveTouch = true;
  const input = {
    selectGamepad,
    pad: null,
    padPrev: [],
    padPressed: new Set(),
    padMenuPressed: new Set(),
    padMenuBlocked: new Set(),
    _padTakeoverBlocked: new Set(),
    _padTakeoverAxes: false,
    _padIdentity: { index: 0, id: 'Standard Gamepad', mapping: 'standard', joyconIndices: null },
    _padIdentityLost: false,
    _padDisconnected: false,
    _padEpoch: 0,
    lastDevice: 'touch',
    _liveTouchContact() {
      touchContactChecks++;
      return liveTouch;
    },
  };

  // Initial neutral poll also proves the real selector prefers the standard pad.
  pollPad.call(input);
  assert.equal(input.pad, pad);
  assert.equal(touchContactChecks, 1, 'evaluated once per pollPad call');

  // Press multiple buttons while touch contact is active -> must not leak into padPressed/padMenuPressed or switch device
  touchContactChecks = 0;
  padButtons[0].pressed = true;
  padButtons[2].pressed = true;
  padButtons[7].value = 0.9;
  pollPad.call(input);
  assert.equal(touchContactChecks, 1, 'single _liveTouchContact evaluation even with multiple pressed buttons');
  assert.equal(input.padPressed.size, 0, 'no padPressed edge during live touch contact');
  assert.equal(input.padMenuPressed.size, 0, 'no padMenuPressed edge during live touch contact');
  assert.equal(input.lastDevice, 'touch');

  // Release buttons, lift touch contact, then press button 0 -> must fire normally and switch to pad
  padButtons[0].pressed = false;
  padButtons[2].pressed = false;
  padButtons[7].value = 0;
  pollPad.call(input);

  liveTouch = false;
  touchContactChecks = 0;
  padButtons[0].pressed = true;
  pollPad.call(input);
  assert.equal(touchContactChecks, 1);
  assert.equal(input.padPressed.has(0), true);
  assert.equal(input.padMenuPressed.has(0), true);
  assert.equal(input.lastDevice, 'pad');
});

test('IN-4: _releaseMouseForTouch resets _touchUnlockPending to false when pointerLockElement !== canvas, and only sets true when canvas holds lock', () => {
  const composed = adaptBuildSource('src/core/input.js', readUpstream('src/core/input.js'));
  const start = composed.indexOf('  _releaseMouseForTouch() {');
  const end = composed.indexOf('\n  _pointerLockHasActivation()', start);
  assert.ok(start > 0 && end > start);

  const canvas = { id: 'game-canvas' };
  const document = { pointerLockElement: null };
  const { _releaseMouseForTouch } = vm.runInNewContext(
    '({' + composed.slice(start, end) + '})',
    { document }
  );

  let exitCalls = 0;
  const input = {
    canvas,
    locked: true,
    _touchRelockWanted: false,
    _touchUnlockPending: true, // even if stale true
    mouse: { left: true, right: false, leftPressed: true, rightPressed: false, dx: 5, dy: -3 },
    exitLock() { exitCalls++; },
  };

  // Case 1: locked === true, but document.pointerLockElement is already null -> must NOT stick _touchUnlockPending = true
  _releaseMouseForTouch.call(input);
  assert.equal(input.locked, false);
  assert.equal(input._touchRelockWanted, true);
  assert.equal(input._touchUnlockPending, false);
  assert.equal(exitCalls, 0);
  assert.equal(input._holdCancelled.has('fire'), true);

  // Case 2: document.pointerLockElement === canvas -> sets _touchUnlockPending = true and calls exitLock()
  document.pointerLockElement = canvas;
  input.locked = true;
  _releaseMouseForTouch.call(input);
  assert.equal(input.locked, false);
  assert.equal(input._touchRelockWanted, true);
  assert.equal(input._touchUnlockPending, true);
  assert.equal(exitCalls, 1);
});

test('IN-5: gyro.mjs preserves owned boundary snapshots and calibration output', () => {
  const listeners = new Map();
  let now = 1000;
  const env = {
    isSecureContext: true,
    DeviceOrientationEvent: function () {},
    DeviceMotionEvent: function () {},
    document: { hidden: false, hasFocus: () => true, documentElement: { lang: 'en' } },
    performance: { now: () => now },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    setTimeout: () => 1,
    clearTimeout() {},
  };

  class FakeGyro {
    constructor() {
      this.supported = true;
      this.enabled = false;
      this.working = false;
      this.dYaw = 0;
      this.dPitch = 0;
      this._q = [0, 0, 0, 1];
      this._qp = [0, 0, 0, 1];
      this._down = [0, 0, -1];
      this._hasQ = false;
      this._tQ = 0;
      this._tRR = 0;
      this._sm = { y: 0, p: 0 };
      this._src = 'ori';
      this._rrScale = 1;
      this._rr = null;
      this._cal = { n: 0, a: 0, b: 0, ra: 0, rb: 0 };
    }
    start() { this.enabled = true; this._hasQ = false; }
    stop() { this.enabled = false; this._hasQ = false; }
    resync() { this._hasQ = false; this._sm.y = this._sm.p = 0; this.dYaw = this.dPitch = 0; }
    discard() { this.dYaw = this.dPitch = 0; }
    _orientation(e) {
      const t = e.timeStamp;
      const rad = (e.alpha * Math.PI) / 180;
      this._q[0] = 0; this._q[1] = 0; this._q[2] = Math.sin(rad / 2); this._q[3] = Math.cos(rad / 2);
      if (this._hasQ) {
        const dt = (t - this._tQ) / 1000;
        this._sample(0, 0, (rad / dt) * 0.01, dt);
        this._calibrate(0, 0, (rad / dt) * 0.01, t);
      }
      this._qp[0] = this._q[0]; this._qp[1] = this._q[1]; this._qp[2] = this._q[2]; this._qp[3] = this._q[3];
      this._tQ = t;
      this._hasQ = true;
    }
    _motion() {}
    _calibrate() {}
    _sample(_wx, _wy, wz, dt) {
      this.dYaw += wz * dt;
    }
  }

  installGyroQuality(FakeGyro, () => 0, () => true, env);
  const g = new FakeGyro();
  assert.equal(g.start(), true);

  // Sample 1 initializes s.boundary
  now = 1016;
  g._orientation({ alpha: 10, beta: 0, gamma: 0, timeStamp: 1016 });
  const s = g._qualityGyro;
  assert.ok(s.boundary, 'boundary initialized on first orientation sample');
  const boundaryRef = s.boundary;
  const qRef = s.boundary.q;
  const initialSnapshot = {time: boundaryRef.time, q: [...qRef]};

  // Previously published snapshots must remain unchanged when later samples arrive.
  for (let i = 2; i <= 10; i++) {
    now = 1000 + i * 16;
    g._orientation({ alpha: 10 + i * 2, beta: 0, gamma: 0, timeStamp: now });
    assert.notEqual(s.boundary, boundaryRef, 'new sample owns its boundary');
    assert.notEqual(s.boundary.q, qRef, 'new sample owns its quaternion');
    assert.deepEqual(boundaryRef, initialSnapshot, 'retained initial snapshot is unchanged');
    assert.equal(s.boundary.time, now);
    assert.equal(s.boundary.q[2], g._q[2]);
    assert.equal(s.boundary.q[3], g._q[3]);
  }
  assert.ok(g.dYaw > 0, 'yaw delta accumulated normally');

  // Verify a nested modification during calibration is repaired before publication.
  const origCal = g._calibrate;
  let nestedRan = false;
  g._calibrate = function (...args) {
    nestedRan = true;
    // Simulate a nested hook corrupting the in-flight quaternion.
    s.boundary.q[2] = 999;
    return origCal.apply(this, args);
  };
  now += 16;
  g._orientation({ alpha: 40, beta: 0, gamma: 0, timeStamp: now });
  assert.equal(nestedRan, true);
  assert.deepEqual(boundaryRef, initialSnapshot, 'initial retained snapshot remains unchanged');
  assert.notEqual(s.boundary.q, qRef);
  assert.equal(s.boundary.q[2], g._q[2], 'corrupted in-flight quaternion repaired');

  g.disposePlatform();
});
