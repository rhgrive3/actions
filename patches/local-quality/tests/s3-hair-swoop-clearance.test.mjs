import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Swoop front lock covers the eyelid at the positions that showed dark pinholes', async () => {
  // Use the same close-up as the visual review, with production mesh and poses.
  let seed = 0x51a7c0de;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const { THREE, Character, S3_BODY_PROPORTION } = await sourceLoadedActorFixture({
    random,
    extraExports: "export { S3_BODY_PROPORTION } from './patches/splatoon3/runtime/body-proportion.mjs';",
  });
  const character = new Character({
    name: 'Hair review', color: '#ff8825', weapon: 'shooter',
    style: { hair: 7, skin: 3, outfit: 7, eyes: 5, hat: 0, brows: 0 },
  });
  const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 100);
  // The reviewed camera used the original 40 mm head drop. Move the whole
  // camera by the added drop; preserve all pixel rays and their depth bounds.
  const headDy = S3_BODY_PROPORTION.head.drop - 0.04;
  camera.position.set(0, 1.28 - headDy, 1.23);
  camera.lookAt(0, 1.22 - headDy, 0);
  camera.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  try {
    for (const lod of ['hero', 'game']) {
      character.setLod(lod);
      for (let i = 0; i < 5; i++) character.update(1/60, { grounded: true, ink: 1, form: 'kid', weapon: 'shooter' });
      character.root.updateMatrixWorld(true);
      character.skeleton.update();
      // Wave wears the side lock on the opposite side from the old Swoop.
      // Mirror each original temple ray exactly; keep the same height and camera.
      for (const [oldX, y] of [[194, 385], [190, 388], [185, 396], [196, 379]]) {
        const x=640-oldX;
        ray.setFromCamera(new THREE.Vector2(2*x/640-1, 1-2*y/640), camera);
        const hits = ray.intersectObject(character.root, true).filter(({ object }) => object.visible && object.parent.visible);
        assert.ok(hits.length > 1 && hits[0].object.name === 'kid:hair:'+lod, `${lod} ray at ${x},${y} must hit the exterior hair first, got ${hits[0]?.object.name}`);
        // The covered target is the eye/eyelid surface right behind the lock, not
        // some other mesh farther back.
        assert.ok(['kid:eyes:'+lod, 'kid:skin:'+lod].includes(hits[1].object.name), `${lod} ray at ${x},${y} must cover the eyelid, got ${hits[1].object.name}`);
        assert.ok(hits[1].distance - hits[0].distance < 0.03, `${lod} ray at ${x},${y}: the lock sits right over the eyelid`);
      }
    }
  } finally { character.dispose(); }
});
