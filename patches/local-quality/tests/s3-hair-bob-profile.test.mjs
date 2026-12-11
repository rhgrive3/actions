import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const GEO = 'src/game/character-geo.js';
const bytes = ({array}) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);

test('Bob side and rear are resculpted without changing the fringe, hats or far mesh', async () => {
  const extraExports = "export {getHairStyle} from './src/game/character-geo.js';";
  const next = await sourceLoadedActorFixture({ extraExports, sourceOnly: true });
  const prior = await sourceLoadedActorFixture({
    extraExports, sourceOnly: true,
    transform(rel, raw) {
      const s = adaptBuildSource(rel, raw);
      if (rel !== GEO) return s;
      const old = s.replace(/const iwBobProfile = bob[^;]+;/, 'const iwBobProfile = false;');
      assert.notEqual(old, s, 'the counterfactual restores the preceding Bob case');
      return old;
    },
  });
  for (const [hat, lod] of [[0,'hero'],[0,'game'],[0,'far'],[1,'hero'],[1,'game']]) {
    const style = { hair: 3, hat, brows: 0 };
    const [a,b] = [next,prior].map(x => x.getHairStyle(style,lod).geo);
    assert.deepEqual(bytes(a.index),bytes(b.index),'same indexed surface');
    const ap = a.attributes.position, bp = b.attributes.position;
    if (hat || lod === 'far') {
      assert.deepEqual(bytes(ap),bytes(bp),'hat/low silhouette stays unchanged');
      continue;
    }
    let side = 0, rear = 0, front = 0;
    for (let i=0;i<ap.count;i++) {
      const dz = ap.getZ(i)-bp.getZ(i), dx = ap.getX(i)-bp.getX(i);
      if (bp.getZ(i) > 0.12 && Math.abs(bp.getX(i)) < 0.055) front = Math.max(front, Math.hypot(dx, dz, ap.getY(i)-bp.getY(i)));
      if (bp.getZ(i) < -0.09) rear = Math.max(rear, dz);
      if (bp.getZ(i) > 0.035 && Math.abs(bp.getX(i)) > 0.145) side = Math.max(side, Math.abs(ap.getX(i))-Math.abs(bp.getX(i)));
    }
    assert.ok(front < 0.0001, 'forehead remains fixed');
    assert.ok(rear >= 0.005 && side >= 0.005, 'back retracts while the cheek section gains width');
  }
});

test('Bob stays in front of the raised eyelid and covers the nape cutout', async () => {
  let seed = 0x51a7c0de;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const { THREE, Character } = await sourceLoadedActorFixture({ random });
  const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 100);
  camera.position.set(1.15, 1.28, 1.5);
  camera.lookAt(0, 1.10, 0);
  camera.updateMatrixWorld(true);
  const character = new Character({
    name:'Hair review', color:'#6b93f4', weapon:'shooter',
    style:{hair:3, skin:3, outfit:7, eyes:5, hat:0, brows:0},
  });
  try {
    character.setLod('hero');
    for (let i=0;i<5;i++) character.update(1/60,{grounded:true,ink:1,form:'kid',weapon:'shooter'});
    character.root.updateMatrixWorld(true);
    character.skeleton.update();
    const ray = new THREE.Raycaster();
    for (const [x,y] of [[321,297],[323,299]]) {
      ray.setFromCamera(new THREE.Vector2(2*x/640-1,1-2*y/640),camera);
      const hits=ray.intersectObject(character.root,true).filter(({object})=>object.visible&&object.parent.visible);
      assert.equal(hits[0]?.object.name, 'kid:hair:hero', `visible hair at ${x},${y}`);
    }
    // The skin mesh drops nape quads under the hairline for all hair styles. A
    // raised valley with no lower return exposes the clipped scalp in rear view.
    for (const x of [-0.016, -0.008, 0, 0.008, 0.016]) {
      for (const y of [0.999, 1.008, 1.017, 1.026, 1.035, 1.044]) {
        ray.set(new THREE.Vector3(x, y, -1), new THREE.Vector3(0, 0, 1));
        const [hit] = ray.intersectObject(character.root, true).filter(({object}) =>
          object.visible && object.parent.visible && /^kid:(hair|skin):hero$/.test(object.name));
        assert.ok(hit && hit.point.z < -0.08, `closed nape at ${x},${y}`);
      }
    }
  } finally { character.dispose(); }
});
