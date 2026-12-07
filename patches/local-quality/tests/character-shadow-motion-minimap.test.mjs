import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptQualitySource } from '../adapter.mjs';
import { installKidShadowProxy, PROXY_LAYER } from '../kid-shadow-proxy.mjs';
import { registerCharacterWarmBatch, createCharacterShadowBatch } from '../character-shadow-batch.mjs';
import { installPortraitCharacterReuse } from '../portrait-work.mjs';

const ROOT = new URL('../../../', import.meta.url);
const readUpstream = (rel) => fs.readFileSync(new URL('inkwave-public/' + rel, ROOT), 'utf8');

test('CH-1: kid-shadow-proxy preserves characterWarmParent so createCharacterShadowBatch batches warmAll on all platforms', async () => {
  const G = { renderer: null };
  const shadowCalls = [];
  const realShadowMap = {
    enabled: true,
    needsUpdate: false,
    render(lights, scene, camera) {
      shadowCalls.push({
        lights: lights.length,
        children: scene.children.length,
        hasProxyLayer: camera.layers.isEnabled(PROXY_LAYER),
      });
    },
  };
  const realRenderer = {
    shadowMap: realShadowMap,
    getRenderTarget() { return null; },
    setRenderTarget() {},
    async compileAsync() {},
  };
  G.renderer = realRenderer;

  const sun = new THREE.DirectionalLight();
  class FakeCharacter {
    constructor(name) {
      this.name = name;
      this.root = new THREE.Group();
      this.kid = new THREE.Group();
      this.root.add(this.kid);
      this.lodSets = [null, null, null];
      this._sourceMotionDisposed = false;
    }
    _tierSet() { return { list: [], meshes: {} }; }
    update() {}
    async warmAll(renderer = G.renderer, camera, target) {
      const grp = new THREE.Group();
      this.kid.add(grp);
      renderer.shadowMap.render([sun], this.root, camera, grp, this.kid);
      this.kid.remove(grp);
      return 'warmed:' + this.name;
    }
  }

  registerCharacterWarmBatch(FakeCharacter);
  // Desktop policy (enabled = () => false) still wraps proto.warmAll in production.
  assert.equal(installKidShadowProxy({ Character: FakeCharacter }, G, THREE, () => false), true);
  assert.equal(
    typeof Object.getOwnPropertyDescriptor(FakeCharacter.prototype.warmAll, Symbol.for('inkwave.characterWarmParent'))?.value,
    'function',
    'kidProxyWarm must expose Symbol.for("inkwave.characterWarmParent")'
  );

  const batch = createCharacterShadowBatch(realRenderer, () => new THREE.Group());
  const camera = new THREE.PerspectiveCamera();
  const c1 = new FakeCharacter('p1');
  const c2 = new FakeCharacter('p2');
  const r1 = await batch.warm(c1, camera, new THREE.Scene());
  const r2 = await batch.warm(c2, camera, new THREE.Scene());
  assert.equal(r1, 'warmed:p1');
  assert.equal(r2, 'warmed:p2');
  assert.equal(shadowCalls.length, 0, 'warmAll calls must be queued in batch, not rendered individually');

  batch.flush();
  assert.equal(shadowCalls.length, 1, 'flush must issue a single batched shadowMap.render');
  assert.equal(shadowCalls[0].children, 2, 'batched shadow render must include both characters');
  assert.equal(shadowCalls[0].hasProxyLayer, true, 'G.renderer.shadowMap must have PROXY_LAYER enabled during shadow pass');
  assert.equal(camera.layers.isEnabled(PROXY_LAYER), false, 'camera layers must be restored after shadow pass');
});

test('CH-2: portrait refreshStyleRig applies s3ProportionRest conditionally, recomputes hairCollision, and preserves hairKeys483', () => {
  // Verify resource-adapter guards s3ProportionRest with typeof check (no ReferenceError in adaptQualitySource-only tests).
  const rawChar = readUpstream('src/game/character.js');
  const qualityOnly = adaptQualitySource('src/game/character.js', rawChar);
  assert.match(qualityOnly, /typeof s3ProportionRest === 'function' \? \{ s3ProportionRest \} : \{\}/);

  const composed = adaptBuildSource('src/game/character.js', rawChar);
  assert.match(composed, /import \{ s3ProportionRest,/);
  assert.match(composed, /typeof s3ProportionRest === 'function' \? \{ s3ProportionRest \} : \{\}/);

  // Runtime check on installPortraitCharacterReuse / refreshStyleRig.
  const BONE_NAMES = ['hips', 'spine', 'chest', 'neck', 'head', 'uArmL', 'fArmL', 'handL', 'uArmR', 'fArmR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'browL', 'browR', 'hair0_0', 'hairTip0'];
  const BONE_PARENT = {
    spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
    uArmL: 'chest', fArmL: 'uArmL', handL: 'fArmL',
    uArmR: 'chest', fArmR: 'uArmR', handR: 'fArmR',
    thighL: 'hips', shinL: 'thighL', footL: 'shinL',
    thighR: 'hips', shinR: 'thighR', footR: 'shinR',
    browL: 'head', browR: 'head', hair0_0: 'head', hairTip0: 'hair0_0',
  };
  const REST = {};
  for (let i = 0; i < BONE_NAMES.length; i++) REST[BONE_NAMES[i]] = new THREE.Vector3(0, i * 0.1 + 0.1, 0);
  REST.uArmL = new THREE.Vector3(-0.2, 1.0, 0); REST.fArmL = new THREE.Vector3(-0.4, 1.0, 0); REST.handL = new THREE.Vector3(-0.6, 1.0, 0);
  REST.uArmR = new THREE.Vector3(0.2, 1.0, 0); REST.fArmR = new THREE.Vector3(0.4, 1.0, 0); REST.handR = new THREE.Vector3(0.6, 1.0, 0);
  REST.thighL = new THREE.Vector3(-0.1, 0.7, 0); REST.shinL = new THREE.Vector3(-0.1, 0.4, 0); REST.footL = new THREE.Vector3(-0.1, 0.1, 0);
  REST.thighR = new THREE.Vector3(0.1, 0.7, 0); REST.shinR = new THREE.Vector3(0.1, 0.4, 0); REST.footR = new THREE.Vector3(0.1, 0.1, 0);
  REST.head = new THREE.Vector3(0, 1.2, 0);
  REST.hair0_0 = new THREE.Vector3(0, 1.35, -0.1);
  REST.hairTip0 = new THREE.Vector3(0, 1.15, -0.2);

  let proportionCalls = 0;
  const s3ProportionRest = (rest) => {
    proportionCalls++;
    rest.hips.y *= 1.15;
    return rest;
  };

  class StubChar {
    static requireWeaponOpponentPalette() {}
    constructor() {
      this.seed = 1;
      this.style = { hair: 0, skin: 0, outfit: 0, eyes: 0, hat: 0, brows: 0 };
      this.color = new THREE.Color(0xff5500);
      this.root = new THREE.Group();
      this.kid = new THREE.Group();
      this.root.add(this.kid);
      this.bones = {};
      this.boneList = [];
      for (const n of BONE_NAMES) {
        const b = new THREE.Bone();
        b.name = n;
        this.bones[n] = b;
        this.boneList.push(b);
      }
      for (const n of BONE_NAMES) {
        const p = BONE_PARENT[n];
        if (p) this.bones[p].add(this.bones[n]);
        else this.kid.add(this.bones[n]);
      }
      this.skeleton = new THREE.Skeleton(this.boneList);
      this.lod = { tier: 1 };
      this.lodSets = [null, null, null];
      this.mats = { skin: new THREE.MeshBasicMaterial() };
      this.matsD = [{}, {}];
      this.u = { uFreckle: { value: 0 } };
      this._wst = { color: this.color };
      this.weapons = {};
      this.hairMeta = [{ dir: new THREE.Vector3(1, 0, 0) }];
      this.hairPh = new Float32Array(1);
      this.hairIn = new Float32Array(3);
      this.hairAx = new Float32Array(6);
      this.hairA1 = new Float32Array(6);
      this.hairA2 = new Float32Array(6);
      this.hairCollision = new Float64Array(4);
      this.hairKeys483 = [{ key: '0.0.0.game.high', lod: 'game', entry: {} }];
      this.hairAnatomy483 = { key: '0.0.0.game.high' };
      this.bl = { next: 0 };
      this.att = { t: 0 };
    }
    _matFor() { return this.mats.skin; }
    _setTier(t) { this.lod.tier = t; this.hairKeys483.push({ key: `${this.style.hair}.${this.style.hat}.0.game.high`, lod: 'game', entry: {} }); }
    setColor() {}
    setWeapon() { this.weapon = { pivot: new THREE.Group() }; }
    setDance() {}
    dispose() {}
  }

  let releasedKeys = 0;
  const api = {
    THREE,
    STYLE: { applyStyleUniforms() {} },
    resolveStyle: (st) => ({ hair: st.hair ?? 0, skin: st.skin ?? 0, outfit: 0, eyes: 0, hat: st.hat ?? 0, brows: 0 }),
    mulberry: () => () => 0.5,
    getHairStyle: () => ({ meta: [{ dir: new THREE.Vector3(0, 0, 1) }] }),
    getRestPositions: () => REST,
    getBoneInverses: () => BONE_NAMES.map(() => new THREE.Matrix4()),
    BONE_NAMES,
    BONE_PARENT,
    HAIR_MAX: 1,
    HAIR_SEGS: 1,
    T_GAME: 1,
    SKIN_TONES: [0xf5c8a8],
    makeSkinMaterial: () => { const m = new THREE.MeshBasicMaterial(); m.userData = {}; return m; },
    HEAD_CTR: new THREE.Vector3(0, 0.1, 0),
    TAU: Math.PI * 2,
    s3ProportionRest,
    REST,
    HEAD_C483: new THREE.Vector3(0, 1.2, 0),
    HAIR_NATIVE_483: () => ({}),
    getHairAnatomy483: (_n, st) => ({
      key: `${st.hair}.${st.hat}.0.game.high`,
      meta: [{ dir: new THREE.Vector3(0, -1, 0) }],
      rest: { hair0_0: new THREE.Vector3(0.12, 1.35, -0.1), hairTip0: new THREE.Vector3(0.12, 1.1, -0.15) },
    }),
    releaseHairAnatomy483: () => {},
    releaseHairKey483: () => { releasedKeys++; },
  };

  installPortraitCharacterReuse(StubChar, api);
  const ch = new StubChar();
  ch.preparePortraitReuse();
  ch.hairCollision.set([9, 9, 9, 243]);

  ch.resetPortraitForRequest({ style: { hair: 2, hat: 4 }, weapon: 'shooter' });

  assert.equal(proportionCalls, 1, 's3ProportionRest must be applied during refreshStyleRig');
  assert.ok(Math.abs(ch.rest.hips.y - REST.hips.y * 1.15) < 1e-6, 'rest.hips.y must reflect s3ProportionRest');
  assert.equal(releasedKeys, 0, 'hairKeys483 must remain held for headgear-lifecycle.fixture.mjs contract');
  assert.ok(ch.hairKeys483.length > 1, 'previous and current hairKeys483 entries must be retained');

  // Verify hairCollision was recomputed from new hairMeta[0].dir x hairIn[0..2].
  const d = ch.hairMeta[0].dir;
  const ix = ch.hairIn[0], iy = ch.hairIn[1], iz = ch.hairIn[2];
  const wx = d.y * iz - d.z * iy, wy = d.z * ix - d.x * iz, wz = d.x * iy - d.y * ix;
  assert.ok(Math.abs(ch.hairCollision[0] - wx) < 1e-12);
  assert.ok(Math.abs(ch.hairCollision[1] - wy) < 1e-12);
  assert.ok(Math.abs(ch.hairCollision[2] - wz) < 1e-12);
  assert.ok(Math.abs(ch.hairCollision[3] - (wx * wx + wy * wy + wz * wz)) < 1e-12);
  assert.notEqual(ch.hairCollision[3], 243, 'stale hairCollision values must be replaced');
});

test('CH-3: source-controller skips 67-bone pose/FK/BodyBalance during settled hidden squid (including formEvent===true && formTime>=formDuration) and resumes immediately on return or specialActive', () => {
  const composed = adaptBuildSource('src/game/motion/source-controller.js', readUpstream('src/game/motion/source-controller.js'));
  assert.match(
    composed,
    /const hiddenSquid=!this\.manual&&!this\.formKid&&this\.formWeight<=0\.001&&!\(this\.formEvent&&this\.formTime<this\.formDuration\)&&!\(c\.actor\?\.specialActive\|\|c\._owner\?\.\(\)\?\.specialActive\)&&\(c\.root\?\.visible===false\|\|c\.kid\?\.visible===false\);/
  );

  // Extract advance() method and execute in an isolated VM harness to verify all branch transitions.
  const start = composed.indexOf(' advance(dt,s={}){');
  assert.notEqual(start, -1, 'advance method must exist');
  const end = composed.indexOf('\n mixUpper(', start);
  assert.ok(end > start);
  const advanceSrc = composed.slice(start, end);

  let sampleCalls = 0;
  let fkCalls = 0;
  let bodyBalanceCalls = 0;

  const HostClass = vm.runInNewContext(
    `(class Host {\n${advanceSrc}\n  choose(a){ return a[0]; }\n  directionClips(){ return [{ name: 'Walk_F', _profBank: null, _profName: '', _prof: null }, { name: 'Walk_B' }, { name: 'Walk_L' }, { name: 'Walk_R' }]; }\n  _ensureHairTargets(){}\n  actionClip(){ return null; }\n  mixUpper(){}\n})`,
    {
      HOST_MOTION: { fps: 60, transitionSeconds: 0.12, directionResponse: 7, runBlendResponse: 12, teleportDistance: 3 },
      SOURCE_WEAPONS: { shooter: 'Nrml' },
      PLAYER: { jumpVel: 8, gravity: 20 },
      SMOOTH: (x) => Math.max(0, Math.min(1, x)),
      smooth5: (x) => Math.max(0, Math.min(1, x)),
      clamp: (x, a, b) => Math.max(a, Math.min(b, x)),
      mod: (a, b) => ((a % b) + b) % b,
      sourceFormDuration: (_self, d) => d,
      sourceFormFrame: () => 0,
      sourceFormClipAdmitted: () => true,
      sourceSampleFk: () => 10,
      nativeWeaponPoseRequired: () => false,
      reverseShotRelease: () => false,
      walkPresentationSpeed: (_c, s) => s,
      motionCadence: (_arg, out) => { out.stepAmplitude = 1; out.cadenceHz = 1.5; return out; },
      locomotionProfile: () => ({ axis: [0, 0, 1], stride: 1, centerPose: {}, feet: [{ strike: 0 }, { strike: 0.5 }] }),
      sampleContactPair: (_p, _f, out) => out,
      beginMotionClips: () => {},
      appendMotionClip: () => {},
      motionDebug: () => {},
      motionDebugScalar: () => {},
      iwMotionResponse24Exp: () => 0.5,
      iwMotionResponse12Exp: () => 0.5,
      iwMotionResponse10Expm1: () => 0.5,
      iwMotionResponse12Expm1: () => 0.5,
      iwMotionResponse7Exp: () => 0.5,
      iwMotionResponse8Expm1: () => 0.5,
      selectNearInvisibleClipTail: () => {},
    }
  );

  const makePose = () => ({
    wp: [new THREE.Vector3(), new THREE.Vector3()],
    copy() { return this; },
    mix() { return this; },
    fk() { fkCalls++; return this; },
  });

  const ctrl = new HostClass();
  const rootPos = new THREE.Vector3(1, 0, 2);
  const c = {
    root: { position: rootPos, rotation: { y: 0 }, visible: true },
    kid: { visible: false },
    squid: { pivot: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() } },
    rest: { footL: new THREE.Vector3(-0.1, 0, 0) },
    limbs: { legL: { a: 0.3, b: 0.3 } },
    boneList: [],
    weaponKind: 'shooter',
    lastShot: 1,
    actor: { specialActive: null },
  };
  Object.assign(ctrl, {
    character: c,
    enabled: true,
    status: 'ready',
    disposed: false,
    active: true,
    wasActive: true,
    manual: null,
    time: 1,
    lastAdvanceTime: 1,
    previousRoot: new THREE.Vector3(1, 0, 2),
    rootSet: true,
    previousYaw: 0,
    turnRate: 0,
    yawStep: 0,
    pivoting: false,
    pivotWeight: 0,
    runBlend: 0,
    strafeBalance: 0,
    walkSpeed: 3,
    runSpeed: 6,
    walk: { stride: 1 },
    run: { stride: 1.5 },
    direction: new Float64Array([1, 0, 0, 0]),
    directionTarget: new Float64Array(4),
    shootBlend: 0,
    shootUntil: 0,
    directionTurnUntil: 0,
    dodgeUntil: 0,
    specialUntil: 0,
    grounded: true,
    airTime: 0,
    launchY: 0,
    landTime: 99,
    formKid: false,
    formWeight: 0,
    formFrom: 0,
    formTime: 0.5,
    formDuration: 0.2,
    formEvent: true, // stays true after first morph in upstream source-controller.js
    action: null,
    phase: 0,
    state: 'idle',
    currentState: '',
    transitionTime: 1,
    fallbacks: new Set(),
    contact: [0, 0],
    lift: [0, 0],
    returnPivotP: new THREE.Vector3(),
    returnPivotQ: new THREE.Quaternion(),
    bank: {
      bones: [{ name: 'hips' }, { name: 'leg1_L' }],
      index: { leg1_L: 0, leg1_R: 1 },
      clips: new Map([
        ['ToHuman', { frames: 12 }],
        ['ToSquid', { frames: 12 }],
        ['WaitHold_Nrml', { frames: 60 }],
        ['Walk_F', { frames: 30 }],
        ['Walk_B', { frames: 30 }],
        ['Walk_L', { frames: 30 }],
        ['Walk_R', { frames: 30 }],
      ]),
      sample() { sampleCalls++; },
    },
    squidBank: {
      clips: new Map([['Sqd_ToHuman', { frames: 12 }], ['Sqd_ToSquid', { frames: 12 }]]),
    },
    pose: makePose(),
    tmp: makePose(),
    overlay: makePose(),
    restGait: makePose(),
    previousPose: makePose(),
    previousBodyPose: makePose(),
    previousBalanceTargets: makePose(),
    gaitTargets: { clear() {}, copy() {}, mix() {} },
    shortTargets: { clear() {} },
    previousTargets: { copy() {} },
    hairTargets: { clear() {}, add() {}, mix() {} },
    previousHairTargets: { copy() {} },
    bodyBalance: {
      pose: makePose(),
      targets: makePose(),
      clear() {},
      add() {},
      apply() { bodyBalanceCalls++; return makePose(); },
    },
    retarget: { scale: 1, lateralScale: 1, reset() {}, contacts: [{ locked: false }, { locked: false }] },
  });

  // Case 1: Settled hidden squid with formEvent === true && formTime >= formDuration -> MUST skip.
  rootPos.set(2, 0, 3);
  ctrl.advance(1 / 60, { form: 'swim', grounded: true });
  assert.equal(ctrl._skippedHiddenFrame, true, 'settled hidden squid must skip human pose');
  assert.equal(sampleCalls, 0);
  assert.equal(fkCalls, 0);
  assert.equal(bodyBalanceCalls, 0);
  assert.equal(ctrl.previousRoot.x, 2, 'previousRoot must still be updated before skipping');
  assert.equal(ctrl.previousRoot.z, 3);

  // Case 2: Active morph (formEvent === true && formTime < formDuration) -> MUST NOT skip.
  ctrl.formTime = 0.05;
  ctrl.advance(1 / 60, { form: 'swim', grounded: true });
  assert.equal(ctrl._skippedHiddenFrame, false, 'active morph must not skip');
  assert.ok(sampleCalls > 0 && fkCalls > 0);
  const samplesAfterMorph = sampleCalls;
  const fkAfterMorph = fkCalls;

  // Case 3: Settled hidden squid with specialActive -> MUST NOT skip.
  ctrl.formTime = 0.5;
  c.actor.specialActive = 'kraken';
  ctrl.advance(1 / 60, { form: 'swim', grounded: true });
  assert.equal(ctrl._skippedHiddenFrame, false, 'active special must not skip');
  assert.ok(sampleCalls > samplesAfterMorph && fkCalls > fkAfterMorph, 'active special must sample and evaluate FK');
  c.actor.specialActive = null;

  // Case 4: Back to settled hidden squid -> skips again.
  const samplesBeforeSkip = sampleCalls;
  ctrl.advance(1 / 60, { form: 'swim', grounded: true });
  assert.equal(ctrl._skippedHiddenFrame, true);
  assert.equal(sampleCalls, samplesBeforeSkip);

  // Case 5: Squid -> Kid transition (form: 'kid') -> formKid updates to true BEFORE hiddenSquid check, resumes on frame 1!
  ctrl.advance(1 / 60, { form: 'kid', grounded: true });
  assert.equal(ctrl.formKid, true, 'formKid must update to true before hiddenSquid guard');
  assert.equal(ctrl._skippedHiddenFrame, false, 'first frame returning to kid form must evaluate immediately');
  assert.ok(sampleCalls > samplesBeforeSkip, 'first frame returning to kid must sample human clip');
});

test('HU-5: minimap-resource-adapter guards empty fctx.putImageData with (flashes || _pb) and releases _alpha/_tm/_tt/_queueSpawnPaths in dispose()', () => {
  const composed = adaptBuildSource('src/game/minimap.js', readUpstream('src/game/minimap.js'));
  assert.match(composed, /if \(flashes \|\| _pb\) this\.fctx\.putImageData\(this\.flashImg, 0, 0, x0, y0, x1 - x0, y1 - y0\);/);
  assert.match(composed, /for \(const key of \['_alpha', '_tm', '_tt', '_queueSpawnPaths'\]\) this\[key\] = null;/);

  // Run composed Minimap in a lightweight VM to test both dispose() cleanup and empty flash skip.
  const runnable = composed
    .replace(/^import .*$/gm, '')
    .replace('export class Minimap', 'class Minimap') + '\nMinimap;';

  const mkCanvas = () => {
    const ctx = {
      putCalls: 0,
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData() { ctx.putCalls++; },
      save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
      drawImage() {}, fill() {}, arc() {}, setLineDash() {},
    };
    return { width: 0, height: 0, _ctx: ctx, getContext: () => ctx };
  };

  const Minimap = vm.runInNewContext(runnable, {
    G: { settings: { minimap: true }, teamColors: null, teamHex: ['#ff8a14', '#2f5bff'], projectiles: null, match: null },
    on: () => {},
    SPECIALS: { storm: { radius: 3.4 }, slam: { radius: 4 } },
    SUB: { bomb: { radius: 3, fuse: 1 } },
    document: { createElement: () => mkCanvas() },
    buildNativeMinimap: () => {},
    buildNativeMinimapAsync: () => {},
    reuseLegacyProjectionFlip: () => false,
    rememberLegacyProjection: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
  });

  const level = { bounds: { minX: 0, maxX: 4, minZ: 0, maxZ: 4 }, blocks: [], spawnPads: [] };
  const paint = { version: 1, paintFaces: [], dead: new Uint8Array(16), grid: new Uint8Array(16) };

  const m1 = new Minimap(level, paint, 2);
  m1._build();
  m1._queueSpawnPaths = [{ x: 1, y: 1 }];
  m1._lastFlashBox = null;
  m1.fctx.putCalls = 0;

  // _drawInk with no newly painted cells (flashes === 0, _pb === null) must skip fctx.putImageData.
  m1._drawInk(0, m1.h, 0, m1.w);
  assert.equal(m1.fctx.putCalls, 0, 'fctx.putImageData must be skipped when flashes === 0 and _pb is null');
  assert.equal(m1._alpha?.constructor?.name, 'Float32Array');
  assert.equal(m1._tm?.constructor?.name, 'Uint8Array');
  assert.equal(m1._tt?.constructor?.name, 'Uint8Array');

  // _drawInk with a previous flash box (_pb !== null) must still upload to clear stale flash pixels.
  m1._lastFlashBox = { x0: 0, y0: 0, x1: m1.w, y1: m1.h };
  m1._drawInk(0, m1.h, 0, m1.w);
  assert.equal(m1.fctx.putCalls, 1, 'fctx.putImageData must run when _pb was present');

  // Replace active map with m2 so m1 can be retired and disposed.
  const m2 = new Minimap(level, paint, 2);
  assert.equal(m2.dispose(), false, 'active minimap must not dispose');
  assert.equal(m1.dispose(), true, 'retired minimap must dispose');
  assert.equal(m1._alpha, null);
  assert.equal(m1._tm, null);
  assert.equal(m1._tt, null);
  assert.equal(m1._queueSpawnPaths, null);
});
