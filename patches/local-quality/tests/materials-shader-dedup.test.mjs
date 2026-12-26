import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { specialProgramKeepers, warmSpecialPrograms } from '../../splatoon3/runtime/special-motion.mjs';
import { warmFirstUseMatchPrograms } from '../match-load-shader-warm.mjs';
import { adaptInkRipplePresentation } from '../ink-ripple-presentation-adapter.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const readRepo = (rel) => fs.readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const threeUrl = pathToFileURL(resolve(REPO_ROOT, 'inkwave-public/vendor/three/build/three.module.js')).href;
const bguPath = resolve(REPO_ROOT, 'inkwave-public/vendor/three/jsm/utils/BufferGeometryUtils.js');
const THREE = await import(threeUrl);

async function loadWithThree(relPath) {
  const cache = new Map();
  const makeSynthetic = (spec, ns) => {
    const keys = Object.keys(ns);
    const mod = new vm.SyntheticModule(keys, function () {
      for (const k of keys) this.setExport(k, ns[k]);
    }, { identifier: spec });
    cache.set(spec, mod);
    return mod;
  };
  makeSynthetic('three', THREE);

  async function link(spec, referencing) {
    if (cache.has(spec)) return cache.get(spec);
    const full = spec === 'three/addons/utils/BufferGeometryUtils.js'
      ? bguPath
      : resolve(dirname(referencing.identifier), spec);
    if (cache.has(full)) return cache.get(full);
    const code = fs.readFileSync(full, 'utf8');
    const mod = new vm.SourceTextModule(code, { identifier: full });
    cache.set(full, mod);
    await mod.link(link);
    return mod;
  }

  const entryPath = resolve(REPO_ROOT, relPath);
  const entry = new vm.SourceTextModule(fs.readFileSync(entryPath, 'utf8'), { identifier: entryPath });
  cache.set(entryPath, entry);
  await entry.link(link);
  await entry.evaluate();
  return { namespace: entry.namespace, cache };
}

const charMatsLoaded = await loadWithThree('inkwave-public/src/game/character-mats.js');
const charMats = charMatsLoaded.namespace;
const ctxMod = charMatsLoaded.cache.get(resolve(REPO_ROOT, 'inkwave-public/src/core/ctx.js'));
const G = ctxMod.namespace.G;
const { createGoldfishMask } = (await loadWithThree('patches/local-quality/headgear/goldfish-mask.js')).namespace;
const { createSamuraiHelmet } = (await loadWithThree('patches/local-quality/headgear/samurai-helmet.js')).namespace;

function withQuality(q, fn) {
  const prevSettings = G.settings;
  const prevGlobal = globalThis.__inkwaveQuality;
  G.settings = { ...(prevSettings || {}), quality: q };
  globalThis.__inkwaveQuality = q;
  try {
    return fn();
  } finally {
    G.settings = prevSettings;
    if (prevGlobal === undefined) delete globalThis.__inkwaveQuality;
    else globalThis.__inkwaveQuality = prevGlobal;
  }
}

test('character-mats: medium/low switches cloth + secondary small-area mats to MeshStandardMaterial while preserving hair/squid/eye/glass/skin as MeshPhysicalMaterial', () => {
  const u = charMats.makeCharUniforms();
  const team = new THREE.Color('#ff8a14');

  for (const q of ['low', 'medium']) {
    withQuality(q, () => {
      const cloth = charMats.makeClothMaterial(u);
      const dark = charMats.getDarkMaterial();
      const fill = charMats.makeInkFillMaterial();
      const plastic = charMats.getPlasticMaterial();
      const ink = charMats.getInkMaterial(team);

      for (const [label, mat] of [
        ['cloth', cloth],
        ['dark', dark],
        ['fill', fill],
        ['plastic', plastic],
        ['ink', ink],
      ]) {
        assert.equal(mat.isMeshStandardMaterial, true, `${q} ${label} should be MeshStandardMaterial`);
        assert.equal(Boolean(mat.isMeshPhysicalMaterial), false, `${q} ${label} must not be MeshPhysicalMaterial`);
      }

      // Preserved signature MeshPhysicalMaterial owners
      const hair = charMats.makeHairMaterial(u);
      const squid = charMats.makeSquidMaterial(u);
      const eye = charMats.makeEyeMaterial(u);
      const glass = charMats.getGlassMaterial();
      const skin = charMats.makeSkinMaterial(u);

      for (const [label, mat] of [
        ['hair', hair],
        ['squid', squid],
        ['eye', eye],
        ['glass', glass],
        ['skin', skin],
      ]) {
        assert.equal(mat.isMeshPhysicalMaterial, true, `${q} ${label} must remain MeshPhysicalMaterial`);
      }
      assert.equal(hair.clearcoat, 1);
      assert.equal(squid.clearcoat, 1);
      assert.equal(eye.clearcoat, 1);
      assert.equal(glass.clearcoat, 1);
    });
  }

  withQuality('high', () => {
    const cloth = charMats.makeClothMaterial(u);
    const dark = charMats.getDarkMaterial();
    const fill = charMats.makeInkFillMaterial();
    const plastic = charMats.getPlasticMaterial();
    const ink = charMats.getInkMaterial(team);

    for (const [label, mat] of [
      ['cloth', cloth],
      ['dark', dark],
      ['fill', fill],
      ['plastic', plastic],
      ['ink', ink],
    ]) {
      assert.equal(mat.isMeshPhysicalMaterial, true, `high ${label} must remain MeshPhysicalMaterial`);
      assert.equal(mat.clearcoat, 1, `high ${label} should retain clearcoat: 1`);
    }
  });
});

test('headgear: goldfish-mask and samurai-helmet downgrade clearcoat physical mats to Standard on medium/low and keep Physical on high', () => {
  const collectMats = (group) => {
    const out = [];
    group.traverse((o) => {
      if (o.isMesh && o.material) out.push(o.material);
    });
    return out;
  };

  for (const q of ['low', 'medium']) {
    const gf = createGoldfishMask({ lod: 'game', quality: q });
    const sm = createSamuraiHelmet({ lod: 'game', quality: q });
    assert.equal(collectMats(gf).some((m) => m.isMeshPhysicalMaterial), false, `goldfish-mask ${q} has no Physical mats`);
    assert.equal(collectMats(sm).some((m) => m.isMeshPhysicalMaterial), false, `samurai-helmet ${q} has no Physical mats`);
  }

  const gfHigh = createGoldfishMask({ lod: 'game', quality: 'high' });
  const smHigh = createSamuraiHelmet({ lod: 'game', quality: 'high' });
  assert.equal(collectMats(gfHigh).some((m) => m.isMeshPhysicalMaterial), true, 'goldfish-mask high keeps Physical mats');
  assert.equal(collectMats(smHigh).some((m) => m.isMeshPhysicalMaterial), true, 'samurai-helmet high keeps Physical mats');
});

test('warmSpecialPrograms: scopes keepers to active match specials and skips shadow pass when shadows are disabled', async () => {
  const compiled = [];
  let shadowRenderCalls = 0;
  let rt = null;
  const renderer = {
    info: { render: { frame: 101 } },
    shadowMap: {
      enabled: false,
      needsUpdate: false,
      render() {
        shadowRenderCalls++;
      },
    },
    getRenderTarget: () => rt,
    setRenderTarget: (next) => {
      rt = next;
    },
    compileAsync: async (obj) => {
      const names = new Set();
      obj.traverse((o) => {
        if (o.name) names.add(o.name);
      });
      compiled.push(names);
      return obj;
    },
  };
  const camera = new THREE.PerspectiveCamera();
  const scene = new THREE.Scene();
  const light = new THREE.DirectionalLight();
  light.castShadow = true;
  scene.add(light);

  const mockG = {
    post: { composer: { readBuffer: {} } },
    actors: [
      { weapon: { special: 'trizooka', type: 'shooter' } },
      { weapon: { special: 'waveBreaker', type: 'slosher' } },
    ],
  };

  await warmSpecialPrograms(THREE, mockG, renderer, camera, scene);

  assert.equal(compiled.length, 1);
  assert.equal(shadowRenderCalls, 0, 'shadowMap.render must be skipped when shadowMap.enabled is false');
  const names = compiled[0];
  assert.equal(names.has('zooka-housing'), true, 'equipped trizooka keeper must be compiled');
  assert.equal(names.has('keeper:zooka-cartridge-transparent'), true, 'equipped trizooka cartridge keeper must be compiled');
  assert.equal(names.has('keeper:wave'), true, 'equipped waveBreaker keeper must be compiled');
  assert.equal(names.has('keeper:waveFront'), true, 'equipped waveFront keeper must be compiled');
  assert.equal(names.has('cooler-glass'), false, 'unequipped tacticooler keeper must be skipped');
  assert.equal(names.has('vac-nozzle'), false, 'unequipped inkVac keeper must be skipped');
  assert.equal(names.has('storm-canister'), false, 'unequipped storm keeper must be skipped');
  assert.equal(names.has('keeper:screen-sheet'), false, 'unequipped screen-sheet keeper must be skipped');
  assert.equal(names.has('keeper:crabBall'), false, 'unequipped crabBall keeper must be skipped');

  // Unscoped specialProgramKeepers(THREE) still returns the complete set for backward compatibility
  const full = specialProgramKeepers(THREE);
  const fullNames = new Set();
  full.traverse((o) => {
    if (o.name) fullNames.add(o.name);
  });
  assert.equal(fullNames.has('cooler-glass'), true);
  assert.equal(fullNames.has('vac-nozzle'), true);
  assert.equal(fullNames.has('keeper:crabBall'), true);
});

test('warmFirstUseMatchPrograms: scopes warmS3Shapes and charger beam to equipped match weapons', async () => {
  const shapeObjs = ['body', 'slashH', 'slashV', 'shell', 'core', 'sparks', 'sheets', 'drill'].map((name) => ({ name }));
  const compiled = [];
  let beamBuilt = 0;
  const makeMockG = (actors) => ({
    actors,
    camera: {},
    scene: {},
    projectiles: {
      warmS3Shapes: () => shapeObjs,
      projectileVisuals: { mesh: { name: 'history', visible: false } },
      beamPool: [],
      _beamMesh: () => {
        beamBuilt++;
        return { name: 'beam', visible: true };
      },
    },
    renderer: {
      getContext: () => ({ isContextLost: () => false }),
      getRenderTarget: () => null,
      setRenderTarget() {},
      compileAsync: async (o) => {
        compiled.push(o.name);
      },
    },
  });

  const m = { attract: false };
  const game = { match: m, R: { composer: { readBuffer: {} } } };
  const flow = { current: () => true };

  // Match with Bloblobber (WeaponSlosherBathtub) + Roller: shell + core plus the existing Roller history fallback, no beam
  await warmFirstUseMatchPrograms(
    game,
    m,
    flow,
    makeMockG([
      { weapon: { id: 's3-slosher-bathtub', catalogRecord: { family: 'slosher', sourceActor: 'WeaponSlosherBathtub' } } },
      { weapon: { id: 'roller', type: 'roller' } },
    ]),
  );
  assert.deepEqual(compiled, ['shell', 'core', 'history']);
  assert.equal(beamBuilt, 0);

  // Match with Charger: compiles beam, skips unneeded S3 shapes
  compiled.length = 0;
  await warmFirstUseMatchPrograms(
    game,
    m,
    flow,
    makeMockG([{ weapon: { id: 'charger', type: 'charger' } }]),
  );
  assert.deepEqual(compiled, ['beam']);
  assert.equal(beamBuilt, 1);

  // The existing warm phase includes exactly the variants used on first fire.
  for (const [id, family, sourceActor, expected] of [
    ['s3-shelter-normal','brella','WeaponShelterNormal',['body','sheets']],
    ['splatling','splatling',undefined,['body']],
    ['s3-spinner-hyper','splatling','WeaponSpinnerHyper',['body']],
    ['s3-brush-normal','brush','WeaponBrushNormal',['history']],
    ['s3-slosher-diffusion','slosher','WeaponSlosherDiffusion',['history']],
    ['shooter','shooter',undefined,['body','sheets']],
  ]) {
    compiled.length = 0;
    const w = sourceActor ? { id,catalogRecord:{ family,sourceActor } } : { id,kind:family };
    await warmFirstUseMatchPrograms(game,m,flow,makeMockG([{weapon:w}]));
    assert.deepEqual(compiled,expected,id);
  }
  m.state = 'playing';
  compiled.length = 0;
  await warmFirstUseMatchPrograms(game,m,flow,makeMockG([{weapon:{kind:'roller'}}]));
  assert.deepEqual(compiled,[],'late warm invocation must not acquire programs during play');
  m.state = 'init';

  // Fallback for an unspecified roster retains every previously warmed program.
  compiled.length = 0;
  await warmFirstUseMatchPrograms(game, m, flow, makeMockG(undefined));
  assert.deepEqual(compiled, ['body', 'slashH', 'slashV', 'shell', 'core', 'sparks', 'sheets', 'drill', 'beam', 'history']);
});

test('native-render: aliasOpaque is enabled on medium quality as well as low', () => {
  const src = readRepo('patches/native-stages/runtime/native-render.mjs');
  assert.ok(src.includes("const aliasOpaque=optimization||quality!=='high';"));
});

test('inkShading + levelMaterial: clearcoat: 1.0 preserved and ripple early-out adapter anchors remain intact', () => {
  const levelMat = readRepo('inkwave-public/src/world/levelMaterial.js');
  assert.ok(levelMat.includes('clearcoat: 1.0'), 'levelMaterial must preserve clearcoat: 1.0 for wet turf gloss');

  const inkShading = readRepo('inkwave-public/src/world/inkShading.js');
  const once = (code, a, b, label) => {
    assert.ok(code.includes(a), `missing anchor: ${label}`);
    return code.replace(a, b);
  };
  const patched = adaptInkRipplePresentation('src/world/inkShading.js', inkShading, once);
  assert.ok(patched.includes('uniform int uRipActiveCount;'));
  assert.ok(patched.includes('if (i >= uRipActiveCount) break;'));
});
