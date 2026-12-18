import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { drawS3Shapes, installS3ProjectileShapes } from '../runtime/s3-projectile-shapes.mjs';
import { SpecialVfxKit } from '../runtime/special-vfx-kit.mjs';
import { warmSpecialPrograms } from '../runtime/special-motion.mjs';

const REPO_ROOT = new URL('../../../', import.meta.url);
const readInkwave = (rel) => fs.readFileSync(new URL(`inkwave-public/${rel}`, REPO_ROOT), 'utf8');

function parseNamedImports(source) {
  const bySpec = new Map();
  const re = /import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]\s*;/g;
  let m;
  while ((m = re.exec(source))) {
    const clause = m[1].trim();
    const spec = m[2];
    const names = bySpec.get(spec) || new Set();
    const brace = clause.match(/\{([\s\S]*?)\}/);
    if (brace) {
      for (const part of brace[1].split(',')) {
        const cleaned = part.trim();
        if (!cleaned) continue;
        const orig = cleaned.split(/\s+as\s+/)[0].trim();
        if (orig) names.add(orig);
      }
    }
    if (!clause.startsWith('{') && !clause.startsWith('*')) {
      names.add('default');
    }
    bySpec.set(spec, names);
  }
  return bySpec;
}

async function loadAdaptedWeaponsModule() {
  const raw = readInkwave('src/game/weapons.js');
  const adapted = adaptBuildSource('src/game/weapons.js', raw);
  const importsBySpec = parseNamedImports(adapted);
  const context = vm.createContext({
    Math, Number, Array, Object, Float32Array, Int32Array, Uint8Array, Uint16Array, Uint32Array,
    Map, Set, WeakMap, WeakSet, Promise, Error, TypeError, RangeError, Symbol, Reflect, Proxy,
    console, performance: { now: () => 0 },
    isFinite, isNaN, parseInt, parseFloat,
  });

  const sharedG = {
    settings: { quality: 'medium', shadows: true },
    renderer: { shadowMap: { enabled: true } },
    camera: { position: new THREE.Vector3(0, 1.5, 0) },
    time: 0,
  };

  const synth = (specifier, exportsObj) => new vm.SyntheticModule(Object.keys(exportsObj), function () {
    for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
  }, { context, identifier: specifier });

  const cache = new Map();
  const resolveImport = async (specifier) => {
    if (cache.has(specifier)) return cache.get(specifier);
    let mod;
    if (specifier === 'three') {
      mod = synth(specifier, { ...THREE, default: THREE });
    } else if (specifier.includes('weapons-fidelity.mjs')) {
      const real = await import('../runtime/weapons-fidelity.mjs');
      mod = synth(specifier, real);
    } else if (specifier.includes('s3-projectile-shapes.mjs')) {
      const real = await import('../runtime/s3-projectile-shapes.mjs');
      mod = synth(specifier, real);
    } else {
      const known = {
        G: sharedG,
        clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
        rand: () => 0.5,
        randRange: (a, b) => (a + b) * 0.5,
        lerp: (a, b, t) => a + (b - a) * t,
        v3: (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z),
        WEAPONS: {},
        SUBS: {},
        SPECIALS: {},
        TEAMS: [{ color: 0xff6600 }, { color: 0x0088ff }],
        S3_SHAPE_OWNED: new Set(),
        appendS3ShapeBlobs: (_s, _b, _shp, _il, _p, count) => count,
        appendSourcedSplashVisuals: (_s, _b, _shp, _il, _p, count) => count,
        ShooterMuzzleDroplets: function () { return { observe() {}, draw() {}, clear() {}, append: (_t, _b, _s, _il, _p, n) => n }; },
      };
      const names = importsBySpec.get(specifier) || new Set(['default']);
      const exportsObj = {};
      for (const k of names) {
        if (k in known) exportsObj[k] = known[k];
        else if (/^[A-Z0-9_]+$/.test(k)) exportsObj[k] = {};
        else exportsObj[k] = function () { if (new.target) return new Proxy({}, { get: (_t, p) => (p === 'then' ? undefined : p === 'append' ? (...a) => a[5] : p === 'draw' ? (_b, _s, n) => n : () => false) }); };
      }
      mod = synth(specifier, exportsObj);
    }
    cache.set(specifier, mod);
    return mod;
  };

  const m = new vm.SourceTextModule(adapted, { context, identifier: 'adapted:src/game/weapons.js' });
  await m.link(async (specifier) => resolveImport(specifier));
  await m.evaluate();
  return { namespace: m.namespace, adapted, G: sharedG };
}

test('weapons-adapter retains one material and uses distance/shape rather than the first loaded quality for visual blobs', async () => {
  const { namespace, adapted, G } = await loadAdaptedWeaponsModule();

  // Structural verification on adapted output
  assert.match(adapted, /new THREE\.SphereGeometry\(1,\s*40,\s*18\)/);
  assert.match(adapted, /new THREE\.SphereGeometry\(1,\s*12,\s*8\)/);
  assert.match(adapted, /this\.blobsLow\s*=\s*new THREE\.InstancedMesh\(geoLow,\s*this\.blobs\.material,\s*MAX_BLOBS\)/);
  assert.match(adapted, /'iw-blob-5-ink-look'/);
  assert.doesNotMatch(adapted, /iw-blob-5-ink-look-std/);

  const { Projectiles } = namespace;
  assert.ok(Projectiles, 'Projectiles class exported');

  // 1. Medium quality
  G.settings = { quality: 'medium', shadows: true };
  G.renderer = { shadowMap: { enabled: true } };
  G.camera = { position: new THREE.Vector3(0, 1.5, 0) };
  const sceneMed = new THREE.Scene();
  const sysMed = new Projectiles(sceneMed);

  assert.equal(sysMed.blobs.geometry.parameters.widthSegments, 40);
  assert.equal(sysMed.blobs.geometry.parameters.heightSegments, 18);
  assert.equal(sysMed.blobsLow.geometry.parameters.widthSegments, 12);
  assert.equal(sysMed.blobsLow.geometry.parameters.heightSegments, 8);
  assert.equal(sysMed.blobsLow.material, sysMed.blobs.material, 'blobsLow shares exact compiled material');
  assert.equal(sysMed.blobs.material.isMeshPhysicalMaterial, true, 'restore baseline clearcoat at every setting');
  assert.equal(sysMed.blobs.material.customProgramCacheKey(), 'iw-blob-5-ink-look');

  // 2. Two-bucket split + partial updateRanges + shadow gating + zero gameplay mutation
  const orange = new THREE.Color(1, 0.4, 0);
  const makeP = (id, pos, vel, vis, inkKind, opts = {}) => ({
    id,
    pos: pos.clone(),
    vel: vel.clone(),
    vis,
    size: vis,
    age: 0.05,
    life: 1.0,
    delay: 0,
    seed: 0.37,
    bounces: 2,
    type: inkKind,
    owner: { color: orange, isLocal: true },
    ...opts,
  });

  const pNearDrop = makeP('nearDrop', new THREE.Vector3(0, 1.5, 5), new THREE.Vector3(0, 0, 20), 0.12, 'drop');
  const pNearLarge = makeP('nearLarge', new THREE.Vector3(2, 1.5, 6), new THREE.Vector3(0, 0, 18), 0.24, 'shot');
  const pDroplet = makeP('droplet', new THREE.Vector3(0, 1.5, 4), new THREE.Vector3(0, 0, 15), 0.08, 'droplet');
  const pBubble = makeP('bubble', new THREE.Vector3(1, 1.5, 4), new THREE.Vector3(0, 0, 10), 0.18, 'bubble');
  const pFarDrop = makeP('farDrop', new THREE.Vector3(0, 1.5, 25), new THREE.Vector3(0, 0, 20), 0.18, 'drop');

  const snapshot = [pNearDrop, pNearLarge, pDroplet, pBubble, pFarDrop].map((p) => ({
    pos: p.pos.clone(), vel: p.vel.clone(), vis: p.vis, size: p.size, age: p.age, life: p.life, bounces: p.bounces,
  }));

  sysMed.list = [pNearDrop, pNearLarge, pDroplet, pBubble, pFarDrop];
  G.renderer.shadowMap.enabled = false;
  sysMed._draw();

  assert.equal(sysMed.blobs.count, 2, 'near drop + near large shot stay in high-detail bucket');
  assert.equal(sysMed.blobsLow.count, 3, 'droplet + bubble + far (>=18m) drop route to low-detail bucket');
  assert.equal(sysMed.blobs.visible, true);
  assert.equal(sysMed.blobsLow.visible, true);
  assert.equal(sysMed.blobs.castShadow, false, 'castShadow gated off when renderer shadowMap disabled');
  assert.equal(sysMed.blobsLow.castShadow, false, 'blobsLow castShadow gated off when shadows disabled');

  assert.equal(sysMed.blobs.instanceMatrix.updateRanges.length, 1);
  assert.equal(sysMed.blobs.instanceMatrix.updateRanges[0].start, 0);
  assert.equal(sysMed.blobs.instanceMatrix.updateRanges[0].count, 2 * 16);
  assert.equal(sysMed.blobsLow.instanceMatrix.updateRanges.length, 1);
  assert.equal(sysMed.blobsLow.instanceMatrix.updateRanges[0].start, 0);
  assert.equal(sysMed.blobsLow.instanceMatrix.updateRanges[0].count, 3 * 16);

  // Zero gameplay mutation check
  [pNearDrop, pNearLarge, pDroplet, pBubble, pFarDrop].forEach((p, idx) => {
    const s = snapshot[idx];
    assert.deepEqual(p.pos.toArray(), s.pos.toArray());
    assert.deepEqual(p.vel.toArray(), s.vel.toArray());
    assert.equal(p.vis, s.vis);
    assert.equal(p.size, s.size);
    assert.equal(p.age, s.age);
    assert.equal(p.life, s.life);
    assert.equal(p.bounces, s.bounces);
  });

  // Enable shadows -> castShadow flips on
  G.renderer.shadowMap.enabled = true;
  sysMed._draw();
  assert.equal(sysMed.blobs.castShadow, true);
  assert.equal(sysMed.blobsLow.castShadow, true);

  const newRoster = () => sysMed.list.map(p=>({...p,pos:p.pos.clone(),vel:p.vel.clone(),owner:{...p.owner}}));
  const firstAfterSetting = newRoster(), freshSession = newRoster();
  // Idle -> both hidden
  sysMed.clear();
  assert.equal(sysMed.blobs.count, 0);
  assert.equal(sysMed.blobsLow.count, 0);
  assert.equal(sysMed.blobs.visible, false);
  assert.equal(sysMed.blobsLow.visible, false);

  // Native setting and rematch reuse this same Projectiles; compare with a
  // fresh high-quality session without rebuilding the existing owner.
  const oldMesh = sysMed.blobs;
  G.settings.quality = 'high';
  const sysHigh = new Projectiles(new THREE.Scene());
  sysMed.list = firstAfterSetting; sysHigh.list = freshSession;
  sysMed._draw();sysHigh._draw();
  assert.equal(sysMed.blobs,oldMesh);
  for(const key of ['blobs','blobsLow']){
    assert.deepEqual(sysMed[key].geometry.parameters,sysHigh[key].geometry.parameters);
    assert.equal(sysMed[key].material.type,sysHigh[key].material.type);
    assert.equal(sysMed[key].material.customProgramCacheKey(),sysHigh[key].material.customProgramCacheKey());
    assert.equal(sysMed[key].count,sysHigh[key].count);
  }
});

test('s3-projectile-shapes: stable shell/core variants, lazy 10x8 shellTrail sharing bubbleMat, dynamic shadow gating and scratch reuse', () => {
  const sceneMed = new THREE.Scene();
  const Gmed = {
    time: 1.0,
    settings: { quality: 'medium', shadows: false },
    renderer: { shadowMap: { enabled: false } },
    camera: { position: new THREE.Vector3(0, 1.5, 0) },
  };
  const owner = { color: new THREE.Color(0.2, 0.8, 1), isLocal: true };
  const bubble = {
    s3Shape: 'bubble',
    delay: 0,
    age: 0.1,
    seed: 0.5,
    vis: 0.28,
    size: 0.28,
    start: new THREE.Vector3(0, 1.5, 0),
    pos: new THREE.Vector3(0, 1.5, 4),
    vel: new THREE.Vector3(0, 0, 16),
    owner,
  };
  const sysMed = { list: [bubble], scene: sceneMed };
  const scratch = {};
  const counts = drawS3Shapes(sysMed, THREE, Gmed, scratch);
  const R = sysMed._s3Shapes;

  assert.equal(counts, scratch, 'reuses caller-supplied scratch out object');
  assert.equal(R.shell.geometry.parameters.widthSegments, 24);
  assert.equal(R.shell.geometry.parameters.heightSegments, 16);
  assert.equal(R.core.geometry.parameters.widthSegments, 20);
  assert.equal(R.core.geometry.parameters.heightSegments, 14);
  assert.ok(R.shellTrail, 'lazily creates shellTrail when trailing micro-bubbles draw');
  assert.equal(R.shellTrail.geometry.parameters.widthSegments, 10);
  assert.equal(R.shellTrail.geometry.parameters.heightSegments, 8);
  assert.equal(R.shellTrail.material, R.shell.material, 'shellTrail shares compiled bubbleMaterial');
  assert.equal(R.shell.material.isShaderMaterial, true, 'bubble Fresnel ShaderMaterial preserved');
  assert.equal(R.core.material.isMeshPhysicalMaterial, true, 'restore baseline core material at every setting');
  assert.equal(R.slashH.castShadow, false, 'slashH castShadow gated off when shadows disabled');
  assert.equal(R.slashV.castShadow, false, 'slashV castShadow gated off when shadows disabled');

  assert.equal(R.shell.count, 1, '1 main Bloblobber shell');
  assert.equal(R.shellTrail.count, 3, '3 trailing micro-bubbles routed to 10x8 shellTrail');
  assert.equal(R.core.count, 1, '1 inner core');
  assert.equal(counts.shell, 4, 'reported shell count preserves total (1 main + 3 trailing)');

  // Existing match pool persists after a live quality change.
  Gmed.settings.quality = 'high';
  drawS3Shapes(sysMed, THREE, Gmed, scratch);
  assert.equal(sysMed._s3Shapes,R);
  assert.equal(R.core.material.customProgramCacheKey(),'s3-core-1');
  assert.equal(R.shell.geometry.parameters.widthSegments,24);

  // Idle hides both shell and shellTrail
  sysMed.list = [];
  drawS3Shapes(sysMed, THREE, Gmed, scratch);
  assert.equal(R.shell.visible, false);
  assert.equal(R.shellTrail.visible, false);
  assert.equal(R.shellTrail.count, 0);

  // Dispose cleans up shellTrail cleanly without throwing or double-disposing shared material
  let matDisposeCount = 0;
  const origDispose = R.shell.material.dispose.bind(R.shell.material);
  R.shell.material.dispose = () => { matDisposeCount++; return origDispose(); };
  R.dispose();
  assert.equal(matDisposeCount, 1, 'shared bubbleMaterial disposed exactly once');
  assert.equal(R.shellTrail, null);

  // High quality retains 24x16 shell, 20x14 core, MeshPhysicalMaterial glossy()
  const sceneHigh = new THREE.Scene();
  const Ghigh = {
    time: 1.0,
    settings: { quality: 'high', shadows: true },
    renderer: { shadowMap: { enabled: true } },
    camera: { position: new THREE.Vector3(0, 1.5, 0) },
  };
  const sysHigh = { list: [bubble], scene: sceneHigh };
  drawS3Shapes(sysHigh, THREE, Ghigh);
  const Rh = sysHigh._s3Shapes;
  assert.equal(Rh.shell.geometry.parameters.widthSegments, 24);
  assert.equal(Rh.shell.geometry.parameters.heightSegments, 16);
  assert.equal(Rh.core.geometry.parameters.widthSegments, 20);
  assert.equal(Rh.core.geometry.parameters.heightSegments, 14);
  assert.equal(Rh.core.material.isMeshPhysicalMaterial, true);
  assert.equal(Rh.slashH.castShadow, true);
  assert.equal(Rh.slashV.castShadow, true);
  Rh.dispose();

  // installS3ProjectileShapes: warmS3Shapes keeps exact 8 eager objects, _draw reuses scratch when G.renderer exists
  class DummyProjectiles {
    constructor(scene) { this.scene = scene; this.list = []; }
    _draw() {}
    clear() { this.list.length = 0; }
  }
  Gmed.settings.quality = 'medium';
  installS3ProjectileShapes({ Projectiles: DummyProjectiles, THREE, G: Gmed });
  const warmScene = new THREE.Scene();
  const dummy = new DummyProjectiles(warmScene);
  const warmed = dummy.warmS3Shapes();
  assert.equal(warmed.length, 8, 'warmS3Shapes preserves 8 eager objects');
  assert.equal(warmScene.children.length, 8, 'warmS3Shapes adds 8 scene children');
  assert.equal(dummy._s3Shapes.shellTrail, null, 'shellTrail starts lazily null after warm');
  dummy._draw();
  const c1 = dummy.s3ShapeCounts;
  dummy._draw();
  const c2 = dummy.s3ShapeCounts;
  assert.equal(c1, c2, 'reuses _s3ShapeCountsScratch across frames when G.renderer is present');
  dummy._s3Shapes.dispose();
});

test('fx.js: persistent shells retain baseline geometry after medium→high and hide idle instance pools', async () => {
  const raw = readInkwave('src/fx/fx.js');
  const adapted = adaptBuildSource('src/fx/fx.js', raw);
  const importsBySpec = parseNamedImports(adapted);
  assert.match(adapted, /new THREE\.IcosahedronGeometry\(1,\s*3\)/);

  const context = vm.createContext({
    Math, Number, Array, Object, Float32Array, Int32Array, Uint8Array, Uint16Array, Uint32Array,
    Map, Set, WeakMap, WeakSet, Promise, Error, TypeError, console, isFinite, isNaN,
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {} }) }) },
  });
  const threeMod = new vm.SyntheticModule([...Object.keys(THREE), 'default'], function () {
    for (const [k, v] of Object.entries(THREE)) this.setExport(k, v);
    this.setExport('default', THREE);
  }, { context, identifier: 'three' });
  const stubMod = (id, exportsObj) => new vm.SyntheticModule(Object.keys(exportsObj), function () {
    for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
  }, { context, identifier: id });

  const fxG = { settings: { quality: 'medium' }, camera: { position: new THREE.Vector3() }, time: 0 };
  const fxMod = new vm.SourceTextModule(adapted, { context, identifier: 'adapted:src/fx/fx.js' });
  await fxMod.link(async (spec) => {
    if (spec === 'three') return threeMod;
    const known = {
      G: fxG,
      QUALITY: { low: { particles: 0.45 }, medium: { particles: 0.7 }, high: { particles: 1 }, ultra: { particles: 1.25 } },
      clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
      rand: () => 0.5,
      randRange: (a, b) => (a + b) * 0.5,
      lerp: (a, b, t) => a + (b - a) * t,
      v3: (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z),
      DEFAULT_INK_VOLUME_URLS: {},
    };
    const names = importsBySpec.get(spec) || new Set(['default']);
    const exportsObj = {};
    for (const k of names) {
      if (k in known) exportsObj[k] = known[k];
      else if (/^[A-Z0-9_]+$/.test(k)) exportsObj[k] = {};
      else exportsObj[k] = function () {};
    }
    return stubMod(spec, exportsObj);
  });
  await fxMod.evaluate();

  const { FX } = fxMod.namespace;
  assert.ok(FX, 'FX class exported');

  const sceneMed = new THREE.Scene();
  const fxMed = new FX(sceneMed, { quality: 0.7 });
  // Three.js IcosahedronGeometry(1, detail) has 20 * (detail + 1)^2 tris: detail 2 = 180, detail 3 = 320
  assert.equal(fxMed.shells.geo.attributes.position.count / 3, 320, 'medium FX shell retains baseline geometry');
  // After an idle update, all 5 instanced pools are hidden
  fxMed.update(1 / 60);
  const pools = Object.entries(fxMed).filter(([, v]) => v && typeof v === 'object' && v.mesh?.isMesh);
  assert.ok(pools.length >= 5, `expected at least 5 FX instanced pools, got ${pools.map(([k]) => k).join(',')}`);
  for (const [k, v] of pools) assert.equal(v.mesh.visible, false, `${k}.mesh hidden when idle`);

  // Spawning a shell makes shells.mesh visible on update, and clear() hides it again
  fxMed._shell(new THREE.Vector3(0, 1, 0), new THREE.Color(1, 0.5, 0), 0.2, 2.0, 1, 0.5, 0.8, 0);
  fxMed.update(1 / 60);
  assert.equal(fxMed.shells.mesh.visible, true, 'active shell flips shells.mesh.visible = true');
  fxMed.clear();
  fxMed.update(1 / 60);
  assert.equal(fxMed.shells.mesh.visible, false, 'cleared shells flips shells.mesh.visible = false');

  // High quality retains detail 3 = 320 tris
  // High quality: set G.settings.quality = 'high' before constructing FX
  fxG.settings.quality = 'high';
  const sceneHigh = new THREE.Scene();
  const fxHigh = new FX(sceneHigh, { quality: 1.0 });
  assert.equal(fxHigh.shells.geo.attributes.position.count / 3, 320, 'high FX_Shells retains 320 tris (detail 3)');
  fxMed.update(1/60);
  assert.deepEqual(fxMed.shells.geo.attributes.position.array,fxHigh.shells.geo.attributes.position.array,
    'an originally-medium persistent FX instance matches a fresh high one');
});

test('special-vfx-kit: persistent shell and band geometries do not capture startup quality', () => {
  const trisOf = (g) => (g.index ? g.index.count / 3 : g.attributes.position.count / 3);
  const sphereHighTris = trisOf(new THREE.SphereGeometry(1, 36, 20));
  const bandHighTris = trisOf(new THREE.CylinderGeometry(1, 1, 1, 72, 4, true));
  const inkBandHighTris = trisOf(new THREE.CylinderGeometry(1, 1, 1, 64, 12, true));

  const sceneMed = new THREE.Scene();
  const kitMed = new SpecialVfxKit(THREE, sceneMed, 0.7);
  assert.equal(trisOf(kitMed.shells.mesh.geometry), sphereHighTris, 'medium shells uses baseline 36x20 sphere');
  assert.equal(trisOf(kitMed.inkShells.mesh.geometry), sphereHighTris, 'medium inkShells uses baseline 36x20 sphere');
  assert.equal(trisOf(kitMed.bands.mesh.geometry), bandHighTris, 'medium bands uses baseline 72x4 cylinder');
  assert.equal(trisOf(kitMed.inkBands.mesh.geometry), inkBandHighTris, 'medium inkBands uses baseline 64x12 cylinder');
  kitMed.dispose();

  const sceneHigh = new THREE.Scene();
  const kitHigh = new SpecialVfxKit(THREE, sceneHigh, 1.0);
  assert.equal(trisOf(kitHigh.shells.mesh.geometry), sphereHighTris, 'high shells retains 36x20 sphere');
  assert.equal(trisOf(kitHigh.inkShells.mesh.geometry), sphereHighTris, 'high inkShells retains 36x20 sphere');
  assert.equal(trisOf(kitHigh.bands.mesh.geometry), bandHighTris, 'high bands retains 72x4 cylinder');
  assert.equal(trisOf(kitHigh.inkBands.mesh.geometry), inkBandHighTris, 'high inkBands retains 64x12 cylinder');
  kitHigh.dispose();
});


test('equipped Drive and Stamper warm the exact shader used by their charged waves after live setting changes',async ()=>{
  const scene = new THREE.Scene();
  const camera=new THREE.PerspectiveCamera();
  const warmed=[];
  let target=null;
  const renderer={
    info:{render:{frame:1}},shadowMap:{enabled:false},
    getRenderTarget:()=>target,setRenderTarget:r=>{target=r;},
    compileAsync(root){
      root.traverse(o=>{if(o.name==='keeper:s3-wet-slash-1')warmed.push(o.material);});
      return Promise.resolve(root);
    },
  };
  const G={scene,camera,renderer,settings:{quality:'medium'},post:{composer:{readBuffer:{}}},actors:[]};
  const sys={list:[],scene};
  const archetypes=[['WeaponSaberLite','s3-splatana-lite'],['WeaponSaberNormal','s3-splatana-normal']];
  try{
    for(const quality of ['medium','high','low']){
      G.settings.quality=quality;
      for(const [sourceActor,id] of archetypes){
        renderer.info.render.frame++;
        const catalogRecord={id,sourceActor,family:'splatana',special:'bubbler'};
        G.actors=[{weapon:{catalogRecord}}];
        const before=warmed.length;
        await warmSpecialPrograms(THREE,G,renderer,camera,scene);
        assert.equal(warmed.length,before+1,'equipped '+id+' warms its wet slash');
        const live={s3Shape:'slash-v',catalog:{r:catalogRecord},vis:.3,owner:{color:new THREE.Color(0xff8800)},
          age:.12,life:.5,delay:0,seed:.42,vel:new THREE.Vector3(0,0,10),pos:new THREE.Vector3(0,.8,3),start:new THREE.Vector3(0,.8,0)};
        sys.list=[live];
        const count=drawS3Shapes(sys,THREE,G);
        const mat=sys._s3Shapes.wetSlashV.material,warm=warmed.at(-1);
        assert.equal(count.slashV,2,'two intentional appearance instances, one gameplay projectile');
        assert.equal(mat.type,warm.type,quality+' '+id+' warm/live material type');
        assert.equal(mat.customProgramCacheKey(),warm.customProgramCacheKey(),quality+' '+id+' warm/live shader program key');
        assert.equal(mat.customProgramCacheKey(),'s3-wet-slash-1');
        assert.equal(mat.clearcoat,warm.clearcoat);
        const geometry=sys._s3Shapes.wetSlashV.geometry;
        assert.ok(geometry.attributes.position.count>0);
        sys.list=[];drawS3Shapes(sys,THREE,G);
        assert.equal(sys._s3Shapes.wetSlashV.geometry,geometry,'pool geometry survives without churn');
      }
    }
  }finally{sys._s3Shapes?.dispose();}
});
