import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const builtSite = process.env.INKWAVE_BUILT_SITE && resolve(process.env.INKWAVE_BUILT_SITE);
const vendorUrl = pathToFileURL(resolve(builtSite || resolve(root, 'inkwave-public'), 'vendor/three/build/three.module.js'));
const specialMotionUrl = pathToFileURL(resolve(builtSite || root, 'patches/splatoon3/runtime/special-motion.mjs'));
const crabSplashUrl = pathToFileURL(resolve(builtSite || root, 'patches/splatoon3/runtime/crab-tank-splash-visual.mjs'));
const s3ShapesUrl = pathToFileURL(resolve(builtSite || root, 'patches/splatoon3/runtime/s3-projectile-shapes.mjs'));

const [
  THREE,
  { specialProgramKeepers, warmSpecialPrograms, installSpecialPresentation },
  { crabSplashProgramKeeper },
  { wetSlashProgramKeeper },
] = await Promise.all([
  import(vendorUrl.href),
  import(specialMotionUrl.href),
  import(crabSplashUrl.href),
  import(s3ShapesUrl.href),
]);

function createFakeRenderer(initialRT = null) {
  const calls = [];
  const shadowCalls = [];
  let rt = initialRT;
  return {
    calls,
    shadowCalls,
    shadowMap: {
      enabled: false,
      needsUpdate: false,
      render(lights, object, camera) {
        shadowCalls.push({ lights: [...lights], object, camera });
      },
    },
    info: { render: { frame: 1 } },
    properties: { get: () => ({}) },
    getRenderTarget: () => rt,
    setRenderTarget(next) { rt = next; },
    compileAsync(object, camera, target) {
      calls.push({ object, camera, target, rt });
      return Promise.resolve(object);
    },
  };
}

test('specialProgramKeepers root Group is detached from any Scene and isolated per THREE instance via WeakMap', () => {
  const keepersA1 = specialProgramKeepers(THREE);
  const keepersA2 = specialProgramKeepers(THREE);
  assert.ok(keepersA1 instanceof THREE.Group);
  assert.equal(keepersA1.name, 'special-program-keepers');
  assert.equal(keepersA1, keepersA2, 'same THREE instance returns the cached keeper Group');
  assert.equal(keepersA1.parent, null, 'keeper root Group is never attached to any THREE.Scene');

  const OTHER_THREE = { ...THREE };
  const keepersB1 = specialProgramKeepers(OTHER_THREE);
  const keepersB2 = specialProgramKeepers(OTHER_THREE);
  assert.notEqual(keepersB1, keepersA1, 'distinct THREE instances get isolated keeper Groups via WeakMap');
  assert.equal(keepersB1, keepersB2, 'second THREE instance also caches its own Group');
  assert.equal(keepersB1.parent, null, 'isolated keeper root Group is also detached from any Scene');
});

test('specialProgramKeepers includes the three new late-link keepers with expected materials and attributes', () => {
  const keepers = specialProgramKeepers(THREE);
  assert.equal(keepers.parent, null);

  const zooka = keepers.children.find((c) => c.userData?.specialKind === 'trizooka');
  const cartridgeKeeper = keepers.getObjectByName('keeper:zooka-cartridge-transparent');
  assert.ok(cartridgeKeeper, 'keeper:zooka-cartridge-transparent must be present');
  assert.equal(cartridgeKeeper.parent, keepers);
  assert.equal(cartridgeKeeper.visible, true);
  assert.equal(cartridgeKeeper.material.transparent, true, 'cartridge keeper must prewarm the transparent shader variant');
  assert.equal(cartridgeKeeper.material.opacity, 1, 'cartridge keeper opacity must be initialized to 1');
  if (zooka?.userData?.cartridge) {
    assert.notEqual(cartridgeKeeper.material, zooka.userData.cartridge.material, 'cartridge keeper owns a cloned material');
  }

  const crabKeeper = keepers.getObjectByName('keeper:s3-crab-detached-splashes');
  assert.ok(crabKeeper, 'keeper:s3-crab-detached-splashes must be present');
  assert.equal(crabKeeper, crabSplashProgramKeeper(THREE), 'reuses the cached crab splash program keeper');
  assert.equal(crabKeeper.parent, keepers);
  assert.equal(crabKeeper.isInstancedMesh, true);
  assert.ok(crabKeeper.material instanceof THREE.MeshPhysicalMaterial);
  assert.ok(crabKeeper.instanceColor != null, 'crab splash keeper preserves instanceColor attribute');
  assert.equal(crabKeeper.count, 0);
  assert.equal(crabKeeper.visible, true);

  const wetSlashKeeper = keepers.getObjectByName('keeper:s3-wet-slash-1');
  assert.ok(wetSlashKeeper, 'keeper:s3-wet-slash-1 must be present');
  assert.equal(wetSlashKeeper, wetSlashProgramKeeper(THREE), 'reuses the cached wet slash program keeper');
  assert.equal(wetSlashKeeper.parent, keepers);
  assert.equal(wetSlashKeeper.isInstancedMesh, true);
  assert.equal(wetSlashKeeper.material.customProgramCacheKey(), 's3-wet-slash-1');
  assert.equal(typeof wetSlashKeeper.material.onBeforeCompile, 'function');
  assert.ok(wetSlashKeeper.instanceColor != null, 'wet slash keeper preserves instanceColor attribute');
  assert.equal(wetSlashKeeper.count, 0);
  assert.equal(wetSlashKeeper.visible, true);
});

test('trizooka m.ejects initializes all ejected cartridge shells with transparent=true', () => {
  const scene = new THREE.Scene();
  const G = { scene, time: 0, actors: [], teamColors: [0xff5500, 0x2266ff] };

  class StubCharacter {
    constructor() {
      this.root = new THREE.Group();
      this.kid = new THREE.Group();
      this.root.add(this.kid);
      this.color = 0xff5500;
      this.kidForm = true;
      this.dance = false;
      this.s3SpecialPresentationEnabled = true;
      this.P = new Float32Array(32);
      this.weapon = { pivot: { visible: true } };
      this.actor = {
        alive: true,
        superJumpState: null,
        specialActive: { id: 'trizooka', phase: 'charge', t: 0 },
      };
      this.actor.character = this;
    }
    _buildPose() {}
    _applyPose() {}
    update() {}
    dispose() {}
    getMuzzle(out) { return out; }
    getAimMuzzle() { return false; }
    setWeapon() {}
  }

  const CHARACTER_CHANNELS = {
    IKR: 0, IKL: 1, LTW: 2, CHEST: 3, SPINE: 4,
    HANDPL: 5, HANDPR: 6, MODELR: 7,
  };
  installSpecialPresentation({
    Character: StubCharacter,
    Actor: null,
    Projectiles: null,
    THREE,
    G,
    CHARACTER_CHANNELS,
    CHARACTER_TIMERS: {},
  });

  const ch = new StubCharacter();
  try {
    ch._buildPose(1 / 60, {});
    const ejects = scene.getObjectByName('trizooka-ejected-cartridges');
    assert.ok(ejects, 'trizooka model initialization creates trizooka-ejected-cartridges in G.scene');
    assert.equal(ejects.children.length, 3, 'pre-allocates 3 cartridge shells');

    const held = ch.kid.getObjectByName('special:trizooka');
    assert.ok(held, 'held trizooka model is attached to ch.kid');

    // Loading prepares the see-through form of what is carried, not of the ejected cartridge or a thrown cloud.
    const carried = special => { let seen = null; G.withHeldSpecialKeepers({ weapon: { special } }, g => { seen = g.children.map(o => o.name); }); return seen; };
    assert.deepEqual(carried('trizooka'), ['special:trizooka']);
    assert.equal(carried('storm').length, 1);
    assert.equal(carried('storm').includes('special:storm-cloud'), false);
    assert.equal(carried('inkVac').length, 2);
    assert.equal(carried('waveBreaker'), null);

    for (const [i, shell] of ejects.children.entries()) {
      assert.equal(shell.visible, false, `shell[${i}] starts hidden before firing`);
      assert.equal(shell.material.transparent, true, `shell[${i}].material.transparent must be true at initialization`);
      if (held.userData?.cartridge) {
        assert.notEqual(shell.material, held.userData.cartridge.material, `shell[${i}] owns a cloned material`);
      }
    }
  } finally {
    ch.dispose();
  }
});

test('warmSpecialPrograms compiles all keepers including the three new ones without error or scene pollution', async () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const G = { scene, post: null };
  const initialRT = new THREE.WebGLRenderTarget(2, 2);
  const renderer = createFakeRenderer(initialRT);

  const keepers = specialProgramKeepers(THREE);
  const result = await warmSpecialPrograms(THREE, G, renderer, camera, scene);
  assert.equal(result, keepers);
  assert.equal(renderer.calls.length, 1);

  const call = renderer.calls[0];
  assert.equal(call.object, keepers);
  assert.equal(call.camera, camera);
  assert.equal(call.target, scene);
  assert.equal(call.rt?.texture?.type, THREE.HalfFloatType, 'compiled against HDR HalfFloat target');
  assert.equal(renderer.getRenderTarget(), initialRT, 'previous render target is restored');
  assert.equal(keepers.parent, null, 'keepers remain detached from any Scene after warmSpecialPrograms');
  assert.equal(scene.children.length, 0, 'warmSpecialPrograms does not add keepers to the target Scene');

  const compiledNames = new Set();
  call.object.traverse((o) => {
    if (o.name) compiledNames.add(o.name);
    assert.equal(o.visible, true, `compiled keeper node ${o.name || o.type} must be visible for compilation`);
  });
  for (const name of [
    'keeper:zooka-cartridge-transparent',
    'keeper:s3-crab-detached-splashes',
    'keeper:s3-wet-slash-1',
  ]) {
    assert.ok(compiledNames.has(name), `warmSpecialPrograms compile target must include ${name}`);
  }

  // Same frame is deduplicated; next frame compiles again without error.
  assert.equal(warmSpecialPrograms(THREE, G, renderer, camera, scene), null);
  assert.equal(renderer.calls.length, 1);

  renderer.info.render.frame++;
  await warmSpecialPrograms(THREE, G, renderer, camera, scene);
  assert.equal(renderer.calls.length, 2);
  assert.equal(renderer.getRenderTarget(), initialRT);

  initialRT.dispose();
});
