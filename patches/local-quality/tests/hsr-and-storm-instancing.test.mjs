import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installSelfOcclusion, selfOcclusionSnapshot } from '../../splatoon3/runtime/self-occlusion.mjs';
import { createStormCloud } from '../../splatoon3/runtime/special-motion.mjs';

function makeRigFixture({ readBuffer = null } = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 100);
  const compileLog = [];
  let activeRT = { name: 'initial-rt' };
  const rtHistory = [];
  let deferredResolvers = [];

  const renderer = {
    getRenderTarget() { return activeRT; },
    setRenderTarget(rt) { activeRT = rt; rtHistory.push(rt); },
    compileAsync(root, cam, target) {
      const materials = [];
      const visibilities = [];
      root.traverse((o) => {
        if (o.isMesh) {
          materials.push({ name: o.name, material: o.material });
          visibilities.push({ name: o.name, visible: o.visible });
        }
      });
      compileLog.push({
        root,
        camera: cam,
        target,
        rt: activeRT,
        materials,
        visibilities,
      });
      return new Promise((resolve) => { deferredResolvers.push(resolve); });
    },
  };

  const G = {
    renderer,
    camera,
    scene,
    match: { local: null, attract: false, controller: null },
    post: { composer: { readBuffer } },
  };

  class Character {
    constructor(isLocal = true) {
      this.isLocal = isLocal;
      this.visible = true;
      this._warmed = null;
      this.root = new THREE.Group();
      this.kid = new THREE.Group();
      this.bodySource = new THREE.MeshPhysicalMaterial({ color: '#ff5522' });
      this.arraySource = [
        new THREE.MeshPhysicalMaterial({ color: '#22aaee' }),
        new THREE.MeshStandardMaterial({ color: '#eeeeee' }),
      ];
      this.body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.7, 0.5), this.bodySource);
      this.body.name = 'body';
      this.body.position.y = 0.85;
      this.multi = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.4, 0.9), this.arraySource);
      this.multi.name = 'multi';
      this.hiddenWeapon = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.6), new THREE.MeshStandardMaterial({ color: '#44dd88' }));
      this.hiddenWeapon.name = 'hiddenWeapon';
      this.hiddenWeapon.visible = false;
      this.kid.add(this.body, this.multi, this.hiddenWeapon);
      this.root.add(this.kid);
      this.bones = { chest: new THREE.Object3D() };
      this.bones.chest.position.y = 0.95;
      this.root.add(this.bones.chest);
    }

    async warmAll(r = G.renderer, c = G.camera, s = G.scene) {
      if (this._warmed) return this._warmed;
      if (!r || !c || !s || !r.compileAsync) return false;
      this._warmed = (async () => {
        // Dynamically add a late hidden tier mesh during warmAll (matches _tierSet)
        if (!this.lateTier) {
          this.lateTierSource = new THREE.MeshPhysicalMaterial({ color: '#aa44ff' });
          this.lateTier = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), this.lateTierSource);
          this.lateTier.name = 'lateTier';
          this.lateTier.visible = false;
          this.kid.add(this.lateTier);
        }
        const rt0 = r.getRenderTarget();
        const p = r.compileAsync(this.root, c, s);
        r.setRenderTarget(rt0);
        await p;
        return 'high';
      })();
      return this._warmed;
    }

    update() {}
    setVisible(v) { this.root.visible = this.visible = !!v; }
    getHeadPosition(out) {
      this.root.updateWorldMatrix(true, true);
      return out.set(0, 1.4, 0).applyMatrix4(this.root.matrixWorld);
    }
    dispose() { this.root.removeFromParent(); this.disposed = true; }
  }

  class CameraRig {
    constructor(actor) {
      this.target = actor;
      this.mode = 'follow';
      this.mapK = 0;
      this.mapOpen = false;
      this.camera = camera;
      this.angle = 0;
      this.distance = 4.5;
      this.side = 0.25;
    }
    update() {
      this.camera.position.set(
        this.side,
        1.85 + Math.sin(this.angle) * this.distance,
        -Math.cos(this.angle) * this.distance,
      );
      this.camera.lookAt(this.side, 1.85, 0);
      this.camera.updateMatrixWorld(true);
    }
  }

  installSelfOcclusion({ THREE, Character, CameraRig, G });
  const ch = new Character(true);
  const bot = new Character(false);
  const actor = { character: ch, alive: true, form: 'kid', remote: false };
  G.match.local = actor;
  const rig = new CameraRig(actor);

  const flushDeferred = async () => {
    while (deferredResolvers.length > 0) {
      const batch = deferredResolvers;
      deferredResolvers = [];
      for (const resolve of batch) resolve();
      await new Promise((r) => setImmediate(r));
    }
  };

  return {
    G, ch, bot, actor, rig, scene, camera, renderer,
    compileLog, rtHistory, flushDeferred,
    getActiveRT: () => activeRT,
    pendingCount: () => deferredResolvers.length,
  };
}

test('HSR exposes native source materials when opaque (>= 0.999) and switches to faded clones only when fading', () => {
  const f = makeRigFixture();
  f.rig.angle = 0;
  f.rig.update(1 / 60);
  assert.equal(selfOcclusionSnapshot(f.ch).opacity, 1);
  assert.equal(f.ch.body.material, f.ch.bodySource);
  assert.equal(f.ch.body.material.customProgramCacheKey().includes('|iwLocalAimFade1'), false);
  assert.equal(f.ch.multi.material, f.ch.arraySource);

  // Fade by looking straight down at the avatar
  f.rig.angle = 1.2;
  for (let i = 0; i < 60; i++) f.rig.update(1 / 60);
  assert(selfOcclusionSnapshot(f.ch).opacity < 0.3);
  assert.notEqual(f.ch.body.material, f.ch.bodySource);
  assert.equal(f.ch.body.material.customProgramCacheKey().includes('|iwLocalAimFade1'), true);
  assert.notEqual(f.ch.multi.material, f.ch.arraySource);
  assert.notEqual(f.ch.multi.material[0], f.ch.arraySource[0]);
  assert.equal(f.ch.multi.material[0].customProgramCacheKey().includes('|iwLocalAimFade1'), true);

  // Restore full opacity -> back to native source materials for Apple TBDR HSR
  f.rig.angle = 0;
  for (let i = 0; i < 60; i++) f.rig.update(1 / 60);
  assert.equal(selfOcclusionSnapshot(f.ch).opacity, 1);
  assert.equal(f.ch.body.material, f.ch.bodySource);
  assert.equal(f.ch.multi.material, f.ch.arraySource);
});

test('0-arg async warmAll compiles both source and faded programs (including late/hidden meshes) and restores synchronously before await', async () => {
  const readBuffer = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
  const f = makeRigFixture({ readBuffer });
  const initialRT = f.getActiveRT();

  // Production call pattern: 0 arguments (defaults to G.renderer, G.camera, G.scene)
  const warmPromise = f.ch.warmAll();
  // First compileAsync is the native source pass
  await Promise.resolve();
  assert.equal(f.compileLog.length, 1);
  const pass1 = f.compileLog[0];
  assert.equal(pass1.camera, f.camera);
  assert.equal(pass1.target, f.scene);
  assert.equal(pass1.materials.find((m) => m.name === 'body').material, f.ch.bodySource);
  assert.equal(pass1.materials.find((m) => m.name === 'lateTier').material, f.ch.lateTierSource);

  // Resolve pass 1 -> triggers warmFaded synchronously in .then()
  await f.flushDeferred();
  const result = await warmPromise;
  assert.equal(result, 'high');
  assert.equal(f.compileLog.length, 2);

  const pass2 = f.compileLog[1];
  assert.equal(pass2.camera, f.camera);
  assert.equal(pass2.target, f.scene);
  assert.equal(pass2.rt, readBuffer, 'uses composer.readBuffer when available');
  // Every mesh including hiddenWeapon and lateTier was visible and using faded clone during pass 2
  for (const v of pass2.visibilities) assert.equal(v.visible, true, `${v.name} visible during faded warm`);
  const bodyFaded = pass2.materials.find((m) => m.name === 'body').material;
  const lateFaded = pass2.materials.find((m) => m.name === 'lateTier').material;
  const multiFaded = pass2.materials.find((m) => m.name === 'multi').material;
  assert.notEqual(bodyFaded, f.ch.bodySource);
  assert.equal(bodyFaded.customProgramCacheKey().includes('|iwLocalAimFade1'), true);
  assert.notEqual(lateFaded, f.ch.lateTierSource);
  assert.equal(lateFaded.customProgramCacheKey().includes('|iwLocalAimFade1'), true);
  assert.notEqual(multiFaded, f.ch.arraySource);

  // State restored after warmFaded
  assert.equal(f.ch.hiddenWeapon.visible, false);
  assert.equal(f.ch.lateTier.visible, false);
  assert.equal(f.getActiveRT(), initialRT);
  assert.equal(f.ch.body.material, f.ch.bodySource);

  // Memoized second warmAll call does not re-compile faded programs
  const secondResult = await f.ch.warmAll();
  assert.equal(secondResult, 'high');
  assert.equal(f.compileLog.length, 2);
});

test('warmFaded restores visibility, renderTarget, and forceFaded synchronously before compileAsync promise resolves', async () => {
  const f = makeRigFixture({ readBuffer: null });
  const initialRT = f.getActiveRT();

  // Start warmAll and resolve ONLY pass 1
  const warmPromise = f.ch.warmAll();
  await Promise.resolve();
  assert.equal(f.compileLog.length, 1);

  // Manually resolve pass 1 so pass 2 starts and stays pending
  const origCompile = f.renderer.compileAsync;
  let pass2Resolve = null;
  let pass2SeenPending = false;
  f.renderer.compileAsync = function (root, cam, target) {
    origCompile.call(this, root, cam, target);
    return new Promise((resolve) => { pass2Resolve = resolve; });
  };
  await f.flushDeferred();

  // Pass 2 compileAsync has been invoked, and its promise is STILL pending
  assert.equal(f.compileLog.length, 2);
  assert.ok(pass2Resolve, 'pass 2 promise should still be pending');
  pass2SeenPending = true;

  // LazyComposer readBuffer === null -> fallback 4x4 HalfFloatType RT used during pass 2
  const pass2RT = f.compileLog[1].rt;
  assert.ok(pass2RT && pass2RT.isWebGLRenderTarget, 'fallback WebGLRenderTarget used when readBuffer is null');
  assert.equal(pass2RT.width, 4);
  assert.equal(pass2RT.height, 4);
  assert.equal(pass2RT.texture.type, THREE.HalfFloatType);

  // Synchronous finally already restored everything BEFORE pass 2 resolved
  assert.equal(f.ch.hiddenWeapon.visible, false);
  assert.equal(f.ch.lateTier.visible, false);
  assert.equal(f.getActiveRT(), initialRT);
  assert.equal(f.ch.body.material, f.ch.bodySource);

  pass2Resolve();
  assert.equal(await warmPromise, 'high');
  assert.equal(pass2SeenPending, true);
});

test('warmAll skips faded compilation for non-local bots, disposed characters, and false returns', async () => {
  const f = makeRigFixture();

  // 1. Non-local character (bot) -> only native pass
  const botP = f.bot.warmAll();
  await f.flushDeferred();
  assert.equal(await botP, 'high');
  assert.equal(f.compileLog.length, 1);

  // 2a. Local character disposed while warmAll is in flight -> warmFaded skipped via s.disposed
  const inFlightP = f.ch.warmAll();
  await Promise.resolve();
  f.ch.dispose();
  await f.flushDeferred();
  assert.equal(await inFlightP, 'high');
  assert.equal(f.compileLog.length, 2, 'only native pass ran; warmFaded skipped when disposed in flight');

  // 2b. Local character disposed before warmAll -> warmFaded skipped
  const fPre = makeRigFixture();
  fPre.ch.dispose();
  const preDisposedP = fPre.ch.warmAll();
  await fPre.flushDeferred();
  assert.equal(await preDisposedP, 'high');
  assert.equal(fPre.compileLog.length, 1, 'only native pass ran; warmFaded skipped for pre-disposed character');

  // 3. Returning false from native warmAll (missing renderer) -> warmFaded skipped
  const f2 = makeRigFixture();
  f2.G.renderer = null;
  const falseRes = await f2.ch.warmAll();
  assert.equal(falseRes, false);
  assert.equal(f2.compileLog.length, 0);
});

test('Promise.all concurrent warmAll across local and bot characters compiles faded once without state race', async () => {
  const f = makeRigFixture({ readBuffer: null });
  const initialRT = f.getActiveRT();

  const all = Promise.all([f.ch.warmAll(), f.bot.warmAll(), f.ch.warmAll()]);
  await f.flushDeferred();
  const results = await all;
  assert.deepEqual(results, ['high', 'high', 'high']);

  // Native pass for ch (1) + native pass for bot (1) + single faded pass for ch (1) = 3
  assert.equal(f.compileLog.length, 3);
  const fadedPasses = f.compileLog.filter((entry) =>
    entry.materials.some((m) => !Array.isArray(m.material) && m.material.customProgramCacheKey().includes('|iwLocalAimFade1')),
  );
  assert.equal(fadedPasses.length, 1);
  assert.equal(f.getActiveRT(), initialRT);
  assert.equal(f.ch.body.material, f.ch.bodySource);
  assert.equal(f.ch.hiddenWeapon.visible, false);
});

test('createStormCloud maintains a single InstancedMesh with count=15 and valid transforms', () => {
  const cloud = createStormCloud(0x33aaff, THREE);
  assert.equal(cloud.children.length, 1);
  const puffs = cloud.children[0];
  assert.equal(puffs.isInstancedMesh, true);
  assert.equal(puffs.count, 15);
  assert.equal(puffs.name, 'storm-cloud-puffs');
  assert.equal(puffs.castShadow, true);

  const m = new THREE.Matrix4();
  for (let i = 0; i < 15; i++) {
    puffs.getMatrixAt(i, m);
    assert.equal(m.elements.every(Number.isFinite), true, `instance ${i} matrix has non-finite values`);
    assert.ok(m.determinant() > 0, `instance ${i} matrix has non-positive scale`);
  }
});
