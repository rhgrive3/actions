import test from 'node:test';
import { register } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installKidShadowProxy } from '../kid-shadow-proxy.mjs';
import { installHiddenFormMatrixBudget } from '../hidden-form-matrix-budget.mjs';

// Match the browser import map for the direct-source Character imports.
register(new URL('../../../scripts/composer-target-three-loader.mjs', import.meta.url), import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

function triCount(geo) {
  return geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
}

test('character.js: FAR_TRIS_MOBILE decimation, opt-in 145px diagnostic, aimed/local protection, instant game<->far, 10m weapon & weapon-glass', async () => {
  const { G } = await import('../../../inkwave-public/src/core/ctx.js');
  const { Character } = await import('../../../inkwave-public/src/game/character.js');

  const prevSettings = G.settings;
  const prevCamera = G.camera;
  const prevRenderer = G.renderer;
  const prevMatch = G.match;
  const prevPerfFlags = G.perfFlags;

  try {
    G.perfFlags = {};
    G.settings = { quality: 'medium', shadows: false };
    G.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
    G.camera.position.set(0, 1.5, 0);
    G.camera.lookAt(0, 1.5, -10);
    G.camera.updateMatrixWorld(true);
    G.camera.updateProjectionMatrix();
    G.renderer = { getSize: (v) => v.set(1280, 720) };
    G.match = { local: { aimPoint: new THREE.Vector3(100, 0, 100) } };

    // 1. FAR_TRIS_MOBILE decimation on medium quality
    const ch = new Character({ team: 0, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: false });
    ch.inWorld = true;
    ch._rendered = true;
    ch.visible = true;

    const farSet = ch._tierSet(2);
    const clothTris = triCount(farSet.meshes.cloth.geometry);
    const skinTris = triCount(farSet.meshes.skin.geometry);
    assert.ok(clothTris <= 2000, `expected cloth:far <= 2000 tris on medium, got ${clothTris}`);
    assert.ok(skinTris <= 1300, `expected skin:far <= 1300 tris on medium, got ${skinTris}`);

    // 2. Medium non-local actor at ~120 CSS px sticks to the stock tier by
    // default. The former Round 2 policy is available only as a diagnostic.
    // e5 = 1 / tan(30deg) = 1.73205; px = 1.32 * 1.73205 / dist * 360 = 823.07 / dist
    // dist = 6.85m -> ~120px (< 145 * 0.88 = 127.6px, > 110 * 0.88 = 96.8px)
    ch._setTier(1);
    ch.root.position.set(0, 0, -6.85);
    ch.root.updateMatrixWorld(true);
    ch._updateLod(1 / 60);
    assert.equal(ch.lod.tier, 1, 'default retains the stock :game physics-bearing Life LOD at ~120px');
    assert.equal(ch.lod.to, -1, 'no default dither transition');
    G.perfFlags.charLodPolicy = true;
    ch._updateLod(1 / 60);
    assert.equal(ch.lod.tier, 2, 'non-local non-aimed actor at ~120px should downgrade to :far on medium');
    assert.equal(ch.lod.to, -1, 'non-local game->far on medium should switch immediately without dither fade');

    // 3. Aimed target at ~120px is protected from early :far downgrade
    ch._setTier(1);
    G.match.local.aimPoint.set(0, 0.66, -6.85);
    ch._updateLod(1 / 60);
    assert.equal(ch.lod.tier, 1, 'aimed target at ~120px should remain at :game on medium');

    // 4. Local player at ~120px is protected from early :far downgrade
    G.match.local.aimPoint.set(100, 0, 100);
    ch.isLocal = true;
    ch._setTier(1);
    ch._updateLod(1 / 60);
    assert.equal(ch.lod.tier, 1, 'local player at ~120px should remain at :game on medium');
    ch.isLocal = false;

    // 5. Far weapon distance (10m on medium) and weapon-glass hidden at :far
    const kitSrc = await fs.readFile(path.join(REPO_ROOT, 'patches/splatoon3/runtime/weapon-models/kit.mjs'), 'utf8');
    assert.ok(kitSrc.includes('off.userData.iwWeaponGlass = glass;'), 'kit.mjs attachWeaponGlass should store off.userData.iwWeaponGlass');
    ch.setWeapon('shooter');
    const wp = ch.weapon;
    assert.ok(wp && wp.off, 'Character.setWeapon should build weapon instance');
    const glassGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const glass = new THREE.Mesh(glassGeo, new THREE.MeshBasicMaterial());
    glass.name = 'weapon-glass';
    wp.off.userData.iwWeaponGlass = glass;
    wp.off.add(glass);

    ch._setTier(1);
    ch.root.position.set(0, 0, -12); // lies between diagnostic 10m and stock 15m
    delete G.perfFlags.charLodPolicy;
    ch._animWeapon(1 / 60, { firing: false }, wp);
    assert.equal(ch._wst.near, true, 'default preserves stock brush contact / weapon decision up to 15m');
    G.perfFlags.charLodPolicy = true;
    ch._animWeapon(1 / 60, { firing: false }, wp);
    assert.equal(ch._wst.near, false, 'the 10m weapon crossover is only the explicit diagnostic');
    assert.equal(glass.visible, true, 'weapon-glass should stay visible at :game tier');

    ch.root.position.set(0, 0, -8); // 8m < 10m threshold on medium
    ch._animWeapon(1 / 60, { firing: false }, wp);
    assert.equal(ch._wst.near, true, 'non-local weapon at 8m on medium should use near presentation');

    ch._setTier(2); // :far
    ch._animWeapon(1 / 60, { firing: false }, wp);
    assert.equal(glass.visible, false, 'weapon-glass should be hidden at :far tier');

    ch._setTier(1); // back to :game
    ch._animWeapon(1 / 60, { firing: false }, wp);
    assert.equal(glass.visible, true, 'weapon-glass should restore visibility at :game tier');

    ch.dispose();
  } finally {
    G.settings = prevSettings;
    G.camera = prevCamera;
    G.renderer = prevRenderer;
    G.match = prevMatch;
    G.perfFlags = prevPerfFlags;
  }
});

test('local-hair/mount.mjs: far decimation for hair & face, frustumCulled=true, and shared face/slot resource lifetimes', async () => {
  const { G } = await import('../../../inkwave-public/src/core/ctx.js');
  const { Character } = await import('../../../inkwave-public/src/game/character.js');
  const { BONE_INDEX } = await import('../../../inkwave-public/src/game/character-geo.js');
  const { mountInkWaveModel } = await import('../../../inkwave-public/local-hair/mount.mjs');

  const prevFetch = globalThis.fetch;
  const prevLoadAsync = THREE.TextureLoader.prototype.loadAsync;
  const prevSettings = G.settings;

  const createdTextures = [];
  const disposedTextures = new Set();
  const reads = [];
  let failurePath = null;

  try {
    G.settings = { quality: 'medium', shadows: false };
    globalThis.fetch = async (url) => {
      const filePath = fileURLToPath(url);
      reads.push(filePath);
      const data = await fs.readFile(filePath, 'utf8');
      return { ok: true, json: async () => JSON.parse(data) };
    };
    THREE.TextureLoader.prototype.loadAsync = async function (url) {
      if (failurePath && String(url).endsWith(failurePath)) throw new Error('simulated missing hair texture');
      const tex = new THREE.Texture();
      tex.name = String(url);
      const origDispose = tex.dispose.bind(tex);
      tex.dispose = () => { disposedTextures.add(tex); origDispose(); };
      createdTextures.push(tex);
      return tex;
    };

    const assetRoot = new URL(pathToFileURL(path.join(REPO_ROOT, 'inkwave-public/local-hair/ink')).href + '/');
    const ch1 = new Character({ team: 0, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: false });
    const ch2 = new Character({ team: 1, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: false });

    const m1 = await mountInkWaveModel(ch1, { THREE, BONE_INDEX, style: 'inkling', slotOverride: '000', packedHair: true, assetRoot });
    const texCountAfterFirst = createdTextures.length;
    const m2 = await mountInkWaveModel(ch2, { THREE, BONE_INDEX, style: 'inkling', slotOverride: '000', packedHair: true, assetRoot });

    assert.equal(createdTextures.length, texCountAfterFirst, 'second actor with same species/slot should reuse cached textures');

    const ch3 = new Character({ team: 1, style: { hair: 1, hat: 0, species: 'inkling' }, isLocal: false });
    const m3 = await mountInkWaveModel(ch3, { THREE, BONE_INDEX, style: 'inkling', slotOverride: '001', packedHair: true, assetRoot });
    assert.equal(reads.filter(p => p.endsWith('/face.json')).length, 1, 'different hairstyles must share the face JSON');
    assert.equal(createdTextures.length, texCountAfterFirst + 1, 'a different slot loads only its own hair texture');
    const sharedFace = m3.group.getObjectByName('INKWAVE face and mouth exterior (batched)').material.map;
    assert.equal(sharedFace, m1.group.getObjectByName('INKWAVE face and mouth exterior (batched)').material.map);
    const texBySlot = slot => createdTextures.find(t => t.name.endsWith('/' + slot + '/hair-pattern.png'));
    const hair000 = texBySlot('000'), hair001 = texBySlot('001');
    assert.ok(hair000 && hair001);

    const faceLayer1 = m1.group.getObjectByName('INKWAVE face and mouth exterior (batched)');
    assert.ok(faceLayer1, 'batched face mesh should exist');
    assert.equal(faceLayer1.frustumCulled, true, 'batched face mesh must have frustumCulled = true');
    assert.ok(faceLayer1.boundingSphere && faceLayer1.boundingSphere.radius > 0.3 && faceLayer1.boundingSphere.radius <= 0.4,
      'batched face mesh should have a tight head-space boundingSphere (~0.35m)');

    const hairMesh1 = m1.group.children.find((o) => o.isMesh && o.name.includes('Har_'));
    assert.ok(hairMesh1, 'hair mesh should exist');
    const nearHairTris = triCount(hairMesh1.geometry);
    assert.ok(nearHairTris > 700, `expected near hair > 700 tris, got ${nearHairTris}`);

    // Switch to :far (tier 2)
    ch1.setLod('far');
    const farFaceTris = triCount(faceLayer1.geometry);
    const farHairTris = triCount(hairMesh1.geometry);
    assert.ok(farFaceTris <= 650, `expected far face <= 650 tris, got ${farFaceTris}`);
    assert.ok(farHairTris <= 650, `expected far hair <= 650 tris, got ${farHairTris}`);

    // Switch back to :game (tier 1)
    ch1.setLod('game');
    assert.equal(triCount(hairMesh1.geometry), nearHairTris, 'hair geometry should restore on return to :game');
    // Also retire inactive tiers, while keeping custom brows shared.
    ch1._updateLod(0);
    const retainedBrows = ch1.meshes.hair.geometry;
    let browDisposals = 0;
    retainedBrows.addEventListener('dispose', () => ++browDisposals);
    const staleDisposals = new Map();
    const watchBody = meshes => {
      for (const part of ['skin', 'cloth']) {
        const g = meshes[part].geometry;
        assert.equal(staleDisposals.has(g), false, 'each mounted fit is a distinct clone');
        staleDisposals.set(g, 0);
        g.addEventListener('dispose', () => staleDisposals.set(g, staleDisposals.get(g) + 1));
      }
    };
    watchBody(ch1.lodSets[2].meshes);
    for (let i = 0; i < 16; i++) {
      watchBody(ch1.meshes);
      G.settings.quality = i % 2 === 0 ? 'high' : 'medium';
      ch1._updateLod(0);
      assert.ok([...staleDisposals.values()].every(n => n === 1), 'retired fit disposed promptly');
      assert.equal(staleDisposals.has(ch1.meshes.skin.geometry), false, 'live mesh does not use a disposed clone');
      assert.equal(ch1.meshes.hair.geometry, retainedBrows);
      assert.equal(browDisposals, 0, 'shared fitted brows survive the rebuild');
      assert.equal(ch1.meshes.eyes.visible, false, 'mounted eyes remain the only visible eye draw');
    }
    assert.equal(staleDisposals.size, 34);

    const m3Face = m3.group.getObjectByName('INKWAVE face and mouth exterior (batched)');
    ch1.setLod('far');
    ch3.setLod('far');
    const sharedFar = m3Face.geometry;
    assert.equal(sharedFar, faceLayer1.geometry, 'static far-face geometry is shared across slots');
    let farDisposals = 0;
    sharedFar.addEventListener('dispose', () => ++farDisposals);

    // Failed slot acquires a face lease but must not dispose the live family or
    // poison the slot; a subsequent request for the same slot succeeds.
    const ch4 = new Character({ team: 0, style: { hair: 1, hat: 0, species: 'inkling' }, isLocal: false });
    const opts4 = { THREE, BONE_INDEX, style: 'inkling', slotOverride: '002', packedHair: true, assetRoot };
    failurePath = '/002/hair-pattern.png';
    await assert.rejects(mountInkWaveModel(ch4, opts4), /simulated missing hair texture/);
    assert.equal(disposedTextures.has(sharedFace), false);
    failurePath = null;
    const m4 = await mountInkWaveModel(ch4, opts4);
    m4.unmount();
    ch4.dispose();

    // Unmount actor 1 and verify shared textures are NOT disposed
    const faceLayer2 = m2.group.getObjectByName('INKWAVE face and mouth exterior (batched)');
    const sharedFaceTex = faceLayer2.material.map;
    m1.unmount();
    assert.ok([...staleDisposals.values()].every(n => n === 1), 'unmount does not dispose the obsolete clones twice');
    assert.equal(browDisposals, 1, 'unmount releases fitted brows once');
    assert.equal(disposedTextures.has(sharedFaceTex), false, 'unmounting one actor must NOT dispose shared cached textures');

    assert.equal(disposedTextures.has(hair000), false, 'live same-slot sibling retains its hair');
    m2.unmount();
    await Promise.resolve();
    assert.equal(disposedTextures.has(hair000), true, 'last same-slot actor releases only its own hair');
    assert.equal(disposedTextures.has(hair001), false);
    assert.equal(disposedTextures.has(sharedFace), false, 'another slot still retains the face');
    assert.equal(farDisposals, 0);
    m3.unmount();
    await Promise.resolve();
    assert.equal(disposedTextures.has(hair001), true);
    assert.equal(disposedTextures.has(sharedFace), true, 'last species actor releases the shared face');
    assert.equal(farDisposals, 1, 'last species actor disposes the shared geometry exactly once');
    const beforeReload = createdTextures.length;
    const remount = await mountInkWaveModel(ch1, { THREE, BONE_INDEX, style: 'inkling', slotOverride: '000', packedHair: true, assetRoot });
    assert.equal(createdTextures.length, beforeReload + texCountAfterFirst, 'a released pack must not be reused');
    remount.unmount();
    ch1.dispose();
    ch2.dispose();
    ch3.dispose();
  } finally {
    globalThis.fetch = prevFetch;
    THREE.TextureLoader.prototype.loadAsync = prevLoadAsync;
    G.settings = prevSettings;
  }
});

test('kid-shadow-proxy.mjs: hides proxies when shadows=OFF and refreshes proxy geometry on far geometry swap', () => {
  class StubCharacter {
    constructor() {
      this.kid = new THREE.Group();
      this.skeleton = new THREE.Skeleton([new THREE.Bone()]);
      this.lodSets = [null, null, null];
      this.mat = new THREE.MeshBasicMaterial();
    }
    _matFor() { return this.mat; }
    _tierSet(t) {
      if (this.lodSets[t]) return this.lodSets[t];
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const m = new THREE.SkinnedMesh(geo, this.mat);
      m.bind(this.skeleton, new THREE.Matrix4());
      m.userData.iwMat = 'skin';
      m.userData.iwShadow = true;
      m.castShadow = true;
      this.kid.add(m);
      this.lodSets[t] = { t, meshes: { skin: m }, list: [m] };
      return this.lodSets[t];
    }
    update() {}
  }

  const G = {
    settings: { shadows: false },
    renderer: { shadowMap: { enabled: false, render() {} } },
  };
  installKidShadowProxy({ Character: StubCharacter }, G, THREE, () => true);

  const ch = new StubCharacter();
  ch._tierSet(1);
  assert.ok(ch._shadowProxies && ch._shadowProxies.length === 1);
  assert.equal(ch._shadowProxies[0].visible, false, 'shadow proxy must be invisible when shadows=OFF');

  // Enable shadows and replace far geometry
  G.settings.shadows = true;
  G.renderer.shadowMap.enabled = true;
  const newFarGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  ch.lodSets[2].meshes.skin.geometry = newFarGeo;
  ch.update(1 / 60, {});
  assert.equal(ch._shadowProxies[0].visible, true, 'shadow proxy must become visible when shadows are re-enabled');
  assert.equal(ch._shadowProxies[0].geometry, newFarGeo, 'shadow proxy must refresh geometry when far mesh geometry changes');
});

test('squid-rig.js: sets frustumCulled=true with boundingSphere radius 1.1', async () => {
  const src = await fs.readFile(path.join(REPO_ROOT, 'inkwave-public/src/game/motion/squid-rig.js'), 'utf8');
  assert.ok(src.includes('mesh.frustumCulled=true;mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,0.2,0),1.1);'),
    'squid-rig.js should enable frustumCulled=true with radius 1.1 boundingSphere');
  assert.equal(src.includes('mesh.frustumCulled=false'), false, 'squid-rig.js should not leave frustumCulled=false');
});

test('hidden-form-matrix-budget.mjs: keeps visible off-screen ch.kid matrixWorld updated to prevent stale origin draws', () => {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.position.set(40, 0, 40);
  const kid = new THREE.Group();
  const squid = new THREE.Group();
  squid.visible = false;
  root.add(kid, squid);
  scene.add(root);
  const G = { scene };
  class StubCharacter {
    constructor() { this.root = root; this.kid = kid; this.squid = squid; this.isLocal = false; this.inWorld = true; }
    update() {}
  }
  installHiddenFormMatrixBudget({ Character: StubCharacter }, G, THREE);
  const ch = new StubCharacter();
  ch.update();
  scene._iwComposerPass = true;
  scene.updateMatrixWorld(false);
  scene._iwComposerPass = false;
  assert.equal(kid.matrixWorld.elements[12], 40, 'visible off-screen ch.kid must update matrixWorld so frustum culling sees real position');
  assert.equal(typeof kid.updateMatrixWorld, 'function', 'hidden-form-matrix-budget keeps native visible kid traversal intact');
});

test('character.js: FAR_TRIS_MOBILE activates on high quality when G.mobile.touch is true (unless charFarDecimate=false)', async () => {
  const { G } = await import('../../../inkwave-public/src/core/ctx.js');
  const { Character } = await import('../../../inkwave-public/src/game/character.js');

  const prevSettings = G.settings;
  const prevMobile = G.mobile;
  const prevGame = G.game;
  const prevPerfFlags = G.perfFlags;

  try {
    G.perfFlags = {};
    G.settings = { quality: 'high', shadows: true };

    // Desktop high quality keeps FAR_TRIS
    G.mobile = { touch: false };
    const chDesktop = new Character({ team: 0, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: false });
    const farDesktop = chDesktop._tierSet(2);
    const deskCloth = triCount(farDesktop.meshes.cloth.geometry);
    const deskSkin = triCount(farDesktop.meshes.skin.geometry);
    chDesktop.dispose();

    // Touch mobile high quality uses FAR_TRIS_MOBILE
    G.mobile = { touch: true };
    const chMobile = new Character({ team: 0, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: false });
    const farMobile = chMobile._tierSet(2);
    const mobCloth = triCount(farMobile.meshes.cloth.geometry);
    const mobSkin = triCount(farMobile.meshes.skin.geometry);

    // The same already-warmed model must restore normal geometry when the
    // player switches to Ultra, then regain the touch geometry when back.
    chMobile.setLod('far');
    chMobile._updateLod(1 / 60);
    G.settings.quality = 'ultra';
    chMobile._updateLod(1 / 60);
    const farUltra = chMobile._tierSet(2);
    assert.equal(triCount(farUltra.meshes.cloth.geometry), deskCloth);
    assert.equal(triCount(farUltra.meshes.skin.geometry), deskSkin);
    G.settings.quality = 'high';
    chMobile._updateLod(1 / 60);
    assert.equal(chMobile._tierSet(2).meshes.cloth.geometry, farMobile.meshes.cloth.geometry);
    assert.equal(chMobile._tierSet(2).meshes.skin.geometry, farMobile.meshes.skin.geometry);
    chMobile.dispose();

    assert.ok(mobCloth <= 2000, `expected cloth:far <= 2000 tris on touch+high, got ${mobCloth}`);
    assert.ok(mobSkin <= 1300, `expected skin:far <= 1300 tris on touch+high, got ${mobSkin}`);
    assert.ok(mobCloth <= deskCloth, `expected touch+high cloth (${mobCloth}) <= desktop+high (${deskCloth})`);
    assert.ok(mobSkin <= deskSkin, `expected touch+high skin (${mobSkin}) <= desktop+high (${deskSkin})`);
    assert.ok(deskCloth > mobCloth || deskSkin > mobSkin, `expected touch+high to decimate more aggressively than desktop+high (cloth ${mobCloth} vs ${deskCloth}, skin ${mobSkin} vs ${deskSkin})`);

    // G.game.mobile.touch fallback matches local-quality adapters
    G.mobile = undefined;
    G.game = { mobile: { touch: true } };
    const chGameMobile = new Character({ team: 0, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: false });
    const farGameMobile = chGameMobile._tierSet(2);
    assert.equal(triCount(farGameMobile.meshes.cloth.geometry), mobCloth);
    assert.equal(triCount(farGameMobile.meshes.skin.geometry), mobSkin);
    chGameMobile.dispose();
    G.game = prevGame;
    G.mobile = { touch: true };

    // Explicit opt-out disables mobileFar even on touch devices
    G.perfFlags = { charFarDecimate: false };
    const chOptOut = new Character({ team: 0, style: { hair: 0, hat: 0, species: 'inkling' }, isLocal: false });
    const farOptOut = chOptOut._tierSet(2);
    assert.equal(triCount(farOptOut.meshes.cloth.geometry), deskCloth);
    assert.equal(triCount(farOptOut.meshes.skin.geometry), deskSkin);
    chOptOut.dispose();
  } finally {
    G.settings = prevSettings;
    G.mobile = prevMobile;
    G.game = prevGame;
    G.perfFlags = prevPerfFlags;
  }
});
