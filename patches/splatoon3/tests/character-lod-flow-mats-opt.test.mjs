import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SRC = path.resolve(process.env.INKWAVE_UPSTREAM_SOURCE || path.join(ROOT, 'inkwave-public'));

let cachedModules;
async function loadTrack7Modules() {
  if (cachedModules) return cachedModules;
  const context = vm.createContext({ console, performance, URL });
  const modules = new Map();
  const load = (requested) => {
    let file = requested.startsWith(path.join(SRC, 'patches') + path.sep)
      ? path.join(ROOT, path.relative(SRC, requested))
      : requested;
    if (file.startsWith(path.join(ROOT, 'src') + path.sep)) {
      file = path.join(SRC, path.relative(ROOT, file));
    }
    if (modules.has(file)) return modules.get(file);
    const source = fs.readFileSync(file, 'utf8');
    const mod = new vm.SourceTextModule(source, {
      context,
      identifier: file,
      initializeImportMeta(meta) { meta.url = pathToFileURL(file).href; },
    });
    modules.set(file, mod);
    return mod;
  };
  const entry = new vm.SourceTextModule(`
    export * as THREE from 'three';
    export { G } from './inkwave-public/src/core/ctx.js';
    export { farGeometry, triCount } from './inkwave-public/src/game/character-lod.js';
    export { hairDetail } from './inkwave-public/src/game/character-hair.js';
    export {
      makeCharUniforms,
      makeSkinMaterial,
      makeClothMaterial,
      makeHairMaterial,
      makeEyeMaterial,
      getGlassMaterial,
      makeInkFillMaterial,
      makeSquidMaterial,
      getPlasticMaterial,
    } from './inkwave-public/src/game/character-mats.js';
    export { installFlowMotion, flowMotionSnapshot } from './patches/splatoon3/runtime/flow-motion.mjs';
  `, { context, identifier: path.join(ROOT, 'track7-unit-entry.mjs') });
  await entry.link((specifier, from) => load(
    specifier === 'three'
      ? path.join(SRC, 'vendor/three/build/three.module.js')
      : specifier.startsWith('three/addons/')
        ? path.join(SRC, 'vendor/three/jsm', specifier.slice('three/addons/'.length))
        : path.resolve(path.dirname(from.identifier), specifier)
  ));
  await entry.evaluate();
  cachedModules = entry.namespace;
  return cachedModules;
}

test('character-lod.js: farGeometry auto-disposes cached decimated geometry once on source dispose and guards self-dispose', async () => {
  const { THREE, farGeometry, triCount } = await loadTrack7Modules();

  // High-poly source geometry -> decimated geometry g !== geo
  const hiGeo = new THREE.SphereGeometry(0.5, 32, 24);
  assert.ok(triCount(hiGeo) > 200);
  const farGeo = farGeometry(hiGeo, 120);
  assert.notEqual(farGeo, hiGeo);
  assert.equal(farGeometry(hiGeo, 120), farGeo, 'cached while source is alive');

  let farDisposeCount = 0;
  farGeo.addEventListener('dispose', () => { farDisposeCount++; });

  hiGeo.dispose();
  assert.equal(farDisposeCount, 1, 'decimated far geometry is disposed when source geometry is disposed');

  // Repeating source dispose must not double-dispose the far geometry
  hiGeo.dispose();
  assert.equal(farDisposeCount, 1, 'listener is one-shot and never double-disposes');

  // Low-poly source geometry (triCount <= target) -> returns geo itself without self-dispose loop
  const loGeo = new THREE.BoxGeometry(1, 1, 1);
  assert.ok(triCount(loGeo) <= 200);
  const sameGeo = farGeometry(loGeo, 200);
  assert.equal(sameGeo, loGeo);

  let loDisposeCount = 0;
  loGeo.addEventListener('dispose', () => { loDisposeCount++; });
  loGeo.dispose();
  assert.equal(loDisposeCount, 1, 'no recursive self-dispose when farGeometry returns source unchanged');
});

test('character-hair.js: hairDetail("far", quality) normalizes k to 1 across all qualities', async () => {
  const { hairDetail } = await loadTrack7Modules();
  const base = hairDetail('far', 'high');
  assert.equal(base.k, 1);
  for (const q of ['low', 'medium', 'high', 'ultra']) {
    const d = hairDetail('far', q);
    assert.equal(d.k, 1, `far detail k must be 1 for quality=${q}`);
    assert.deepEqual(d, base, `far detail object must be identical for quality=${q}`);
  }
  assert.equal(hairDetail('game', 'low').k, 0.6);
  assert.equal(hairDetail('game', 'medium').k, 0.8);
  assert.equal(hairDetail('hero', 'high').k, 1);
  assert.equal(hairDetail('hero', 'ultra').k, 1.25);
});

test('character-mats.js: skin/cloth PBR simplification by G.settings.quality and immutable customProgramCacheKeys', async () => {
  const {
    G,
    makeCharUniforms,
    makeSkinMaterial,
    makeClothMaterial,
    makeHairMaterial,
    makeEyeMaterial,
    getGlassMaterial,
    makeInkFillMaterial,
    makeSquidMaterial,
    getPlasticMaterial,
  } = await loadTrack7Modules();

  const prevSettings = G.settings;
  try {
    const u = makeCharUniforms();
    for (const q of ['low', 'medium', 'high', 'ultra']) {
      G.settings = { quality: q };
      const skin = makeSkinMaterial(u, '#f2c7a5');
      const cloth = makeClothMaterial(u);
      const hair = makeHairMaterial(u);
      const squid = makeSquidMaterial(u, false);

      assert.equal(skin.clearcoat, 0, `skin.clearcoat must be 0 at quality=${q}`);
      assert.equal(skin.sheen, 1, `skin.sheen remains enabled at quality=${q}`);

      const expectLowMed = q === 'low' || q === 'medium';
      assert.equal(cloth.isMeshStandardMaterial, true, `cloth remains lit PBR at quality=${q}`);
      assert.equal(!!cloth.isMeshPhysicalMaterial, !expectLowMed, `cloth physical shader tier at quality=${q}`);
      assert.equal(cloth.clearcoat, expectLowMed ? undefined : 1, `cloth.clearcoat at quality=${q}`);
      assert.equal(cloth.sheen, expectLowMed ? undefined : 1, `cloth.sheen at quality=${q}`);
      assert.equal(cloth.customProgramCacheKey(), 'iw-cloth4', `cloth cache key at quality=${q}`);

      // Hair & squid materials remain untouched
      assert.ok(hair.clearcoat > 0, `hair.clearcoat unchanged at quality=${q}`);
      assert.ok(squid.clearcoat > 0, `squid.clearcoat unchanged at quality=${q}`);

      skin.dispose(); cloth.dispose(); hair.dispose(); squid.dispose();
    }

    // Verify all 7 customProgramCacheKey contracts are untouched
    G.settings = { quality: 'high' };
    const skin = makeSkinMaterial(u, '#f2c7a5');
    const cloth = makeClothMaterial(u);
    const hair = makeHairMaterial(u);
    const eye = makeEyeMaterial(u);
    const glass = getGlassMaterial();
    const fill = makeInkFillMaterial();
    const squid = makeSquidMaterial(u, false);
    const squidGhost = makeSquidMaterial(u, true);
    const plastic = getPlasticMaterial();

    assert.equal(skin.customProgramCacheKey(), 'iw-skin4');
    assert.equal(cloth.customProgramCacheKey(), 'iw-cloth4');
    assert.equal(hair.customProgramCacheKey(), 'iw-hair4');
    assert.equal(eye.customProgramCacheKey(), 'iw-eye4');
    assert.equal(glass.customProgramCacheKey(), 'iw-glass3');
    assert.equal(fill.customProgramCacheKey(), 'iw-fill3');
    assert.equal(squid.customProgramCacheKey(), 'iw-squid4');
    assert.equal(squidGhost.customProgramCacheKey(), 'iw-squid-ghost5');
    assert.equal(plastic.customProgramCacheKey(), 'iw-plastic3');

    skin.dispose(); cloth.dispose(); hair.dispose(); eye.dispose();
    fill.dispose(); squid.dispose(); squidGhost.dispose();
  } finally {
    G.settings = prevSettings;
  }
});

test('flow-motion.mjs: borrows :far geometry, sets frustumCulled+boundingSphere margin, tracks kidFarSources, and retires stale shells across all tiers', async () => {
  const { THREE, installFlowMotion, flowMotionSnapshot } = await loadTrack7Modules();

  function makeDummyMat() {
    return {
      vertexColors: false,
      onBeforeCompile(shader) { shader.uniforms = shader.uniforms || {}; },
    };
  }
  function makeSkinnedPart(name, iwMat, radius, skeleton, parent) {
    const geo = new THREE.SphereGeometry(radius, 8, 6);
    geo.computeBoundingSphere();
    const count = geo.attributes.position.count;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(count * 4).fill(0.25), 4));
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
    mesh.name = name;
    mesh.userData.iwMat = iwMat;
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.visible = true;
    parent.add(mesh);
    return mesh;
  }
  function makeTierSet(tierName, skeleton, parent, { includeExtra = false, radiusScale = 1 } = {}) {
    const skin = makeSkinnedPart(`kid:skin:${tierName}`, 'skin', 0.4 * radiusScale, skeleton, parent);
    const cloth = makeSkinnedPart(`kid:cloth:${tierName}`, 'cloth', 0.5 * radiusScale, skeleton, parent);
    const hair = makeSkinnedPart(`kid:hair:${tierName}`, 'hair', 0.3 * radiusScale, skeleton, parent);
    const meshes = { skin, cloth, hair };
    const list = [skin, cloth, hair];
    if (includeExtra) {
      const extra = makeSkinnedPart(`kid:collarExtra:${tierName}`, 'cloth', 0.25 * radiusScale, skeleton, parent);
      meshes.collarExtra = extra;
      list.push(extra);
    }
    return { meshes, list };
  }

  class DummyCharacter {
    constructor(actor) {
      this._act = actor;
      this.visible = true;
      this.kidForm = true;
      this.form = 'kid';
      this.grounded = true;
      this.t = 0;
      this.wGlow = 0;
      this.seed = 7;
      this.color = new THREE.Color('#ff8a14');
      this.u = { uGlow: { value: new THREE.Color(0, 0, 0) } };
      this.root = new THREE.Group();
      this.kid = new THREE.Group();
      this.squidRoot = new THREE.Group();
      this.squidRoot.visible = false;
      this.root.add(this.kid, this.squidRoot);
      const bone = new THREE.Bone();
      this.root.add(bone);
      this.bones = { hips: bone, spine: bone, head: bone };
      this.skeleton = new THREE.Skeleton([bone]);
      this.rest = { hips: { y: 0.7 }, footL: { y: 0 } };
      this.mats = { skin: makeDummyMat(), cloth: makeDummyMat(), hair: makeDummyMat(), squid: makeDummyMat() };
      const squidBody = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial());
      this.squidRoot.add(squidBody);
      this.squid = { body: squidBody, pivot: this.squidRoot };
      this.lod = { tier: 0, to: -1, f: 0 };
      this.lodSets = [
        makeTierSet('hero', this.skeleton, this.kid, { includeExtra: true, radiusScale: 1.0 }),
        makeTierSet('game', this.skeleton, this.kid, { includeExtra: false, radiusScale: 0.9 }),
        null,
      ];
      this._dt = 1 / 60;
    }
    _owner() { return this._act; }
    update(dt = 1 / 60) { this._dt = dt; }
    setVisible(v) { this.visible = !!v; this.root.visible = !!v; }
    dispose() {}
  }
  class DummyActor {
    constructor() {
      this.alive = true;
      this.s3 = { flow: { active: true, remaining: 8 } };
      this.character = new DummyCharacter(this);
    }
    reset() { this.s3.flow.active = false; this.s3.flow.remaining = 0; }
    splat() { this.alive = false; }
  }

  installFlowMotion({ THREE, Character: DummyCharacter, Actor: DummyActor, G: {} });

  const actor = new DummyActor();
  const ch = actor.character;

  // 1. When :far is not yet built, tier 0 falls back to hero mesh.geometry and sets frustumCulled + boundingSphere margin
  ch.lod.tier = 0;
  ch.update(1 / 60);

  const heroShellsBeforeFar = ch.kid.children.filter(o => o.name.startsWith('s3-flow-edge:kid:') && o.name.endsWith(':hero'));
  assert.equal(heroShellsBeforeFar.length, 4);
  for (const shell of heroShellsBeforeFar) {
    const active = ch.lodSets[0].list.find(m => 's3-flow-edge:' + m.name === shell.name);
    assert.ok(active);
    assert.equal(shell.frustumCulled, true);
    assert.equal(shell.skeleton, active.skeleton);
    assert.equal(shell.parent, active.parent);
    assert.equal(shell.geometry.index, active.geometry.index, 'falls back to active geometry when :far absent');
    assert.notEqual(shell.geometry.boundingSphere, active.geometry.boundingSphere);
    assert.ok(Math.abs(shell.geometry.boundingSphere.radius - (active.geometry.boundingSphere.radius + 0.65)) < 1e-6);
  }

  // Track disposal of initial tier 0 shell views when :far is built later
  const retiredOnFarAttach = new Map(heroShellsBeforeFar.map(s => [s.geometry, 0]));
  for (const geo of retiredOnFarAttach.keys()) {
    geo.addEventListener('dispose', () => retiredOnFarAttach.set(geo, retiredOnFarAttach.get(geo) + 1));
  }

  // 2. Build :far (without collarExtra) -> tier 0 shells rebuild via kidFarSources, borrowing :far for matching parts and falling back for missing parts
  ch.lodSets[2] = makeTierSet('far', ch.skeleton, ch.kid, { includeExtra: false, radiusScale: 0.6 });
  ch.update(1 / 60);

  for (const count of retiredOnFarAttach.values()) {
    assert.equal(count, 1, 'old hero views are retired once when :far appears');
  }
  for (const oldShell of heroShellsBeforeFar) {
    assert.equal(oldShell.parent, null, 'old hero shell detached');
  }

  const heroShellsWithFar = ch.kid.children.filter(o => o.name.startsWith('s3-flow-edge:kid:') && o.name.endsWith(':hero'));
  assert.equal(heroShellsWithFar.length, 4);
  for (const shell of heroShellsWithFar) {
    const active = ch.lodSets[0].list.find(m => 's3-flow-edge:' + m.name === shell.name);
    const partKey = active.name.split(':')[1];
    const farMatch = ch.lodSets[2].meshes[partKey] || null;
    const expectedGeoSource = farMatch || active;
    assert.equal(shell.frustumCulled, true);
    assert.equal(shell.skeleton, active.skeleton);
    assert.equal(shell.geometry.index, expectedGeoSource.geometry.index, `part ${partKey} uses ${farMatch ? ':far' : 'fallback'} geometry`);
    assert.ok(Math.abs(shell.geometry.boundingSphere.radius - (expectedGeoSource.geometry.boundingSphere.radius + 0.65)) < 1e-6);
    assert.equal(shell.visible, true);
  }

  // 3. Also populate tier 1 shells, then simulate quality rebuild wiping lodSets[0], lodSets[1], lodSets[2]
  ch.lod.tier = 1;
  ch.update(1 / 60);
  const gameShellsBeforeRebuild = ch.kid.children.filter(o => o.name.startsWith('s3-flow-edge:kid:') && o.name.endsWith(':game'));
  assert.equal(gameShellsBeforeRebuild.length, 3);

  const staleAllTiers = [...heroShellsWithFar, ...gameShellsBeforeRebuild];
  const staleDisposeCounts = new Map(staleAllTiers.map(s => [s.geometry, 0]));
  for (const geo of staleDisposeCounts.keys()) {
    geo.addEventListener('dispose', () => staleDisposeCounts.set(geo, staleDisposeCounts.get(geo) + 1));
  }

  // Quality rebuild: remove old source meshes, replace lodSets with fresh tier 1 only (tier 0 & tier 2 become null)
  for (const set of ch.lodSets) if (set) for (const m of set.list) m.removeFromParent();
  ch.lodSets = [
    null,
    makeTierSet('game', ch.skeleton, ch.kid, { includeExtra: false, radiusScale: 0.95 }),
    null,
  ];
  ch.lod.tier = 1;
  ch.update(1 / 60);

  // Both tier 0 (otherTier) and tier 1 stale shells must be retired and disposed once
  for (const oldShell of staleAllTiers) {
    assert.equal(oldShell.parent, null, `stale shell ${oldShell.name} from all tiers must be detached`);
  }
  for (const count of staleDisposeCounts.values()) {
    assert.equal(count, 1, 'every stale shell view from current and other tiers is disposed once');
  }
  const activeShellsAfterRebuild = ch.kid.children.filter(o => o.name.startsWith('s3-flow-edge:'));
  assert.equal(activeShellsAfterRebuild.length, 3, 'only rebuilt active tier shells remain attached');
  assert.equal(flowMotionSnapshot(ch).shells, 4, '3 kid shells + 1 squid shell');

  ch.dispose();
});
