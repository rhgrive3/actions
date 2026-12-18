import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';

const ROOT_URL = new URL('../../../', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, ROOT_URL), 'utf8');

async function loadLifecycleMergeHelpers() {
  const src = read('patches/local-quality/headgear/lifecycle.mjs');
  const threeUrl = pathToFileURL(new URL('inkwave-public/vendor/three/build/three.module.js', ROOT_URL).pathname).href;
  const stub = `data:text/javascript,export const G={};export const headSurf=()=>{};export const HEADGEAR=[];export const withHeadgearSignals=()=>{};`;
  const rewritten = src
    .replace("from 'three'", `from '${threeUrl}'`)
    .replace("from '../../../src/core/ctx.js'", `from '${stub}'`)
    .replace("from '../../../src/game/character-geo.js'", `from '${stub}'`)
    .replace("from './catalog.mjs'", `from '${stub}'`)
    .replace("from '../../../src/game/character-mats.js'", `from '${stub}'`);
  return import(`data:text/javascript;base64,${Buffer.from(rewritten).toString('base64')}`);
}

function extractMethod(source, className, methodName) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const cls = ast.body.map((n) => n.declaration || n).find((n) => n.type === 'ClassDeclaration' && n.id.name === className);
  assert.ok(cls, `class ${className} not found`);
  const m = cls.body.body.find((n) => n.key?.name === methodName);
  assert.ok(m, `method ${className}.${methodName} not found`);
  return source.slice(m.start, m.end);
}

test('lifecycle.mjs has zero BufferGeometryUtils external dependency', () => {
  const src = read('patches/local-quality/headgear/lifecycle.mjs');
  assert.equal(src.includes('BufferGeometryUtils'), false, 'must not import BufferGeometryUtils');
  assert.equal(src.includes('mergeGeometries'), false, 'must use lightweight inline mergeRigidGeometries');
});

test('mergeRigidGeometries merges indexed, non-indexed, mixed, and color attributes accurately', async () => {
  const { mergeRigidGeometries } = await loadLifecycleMergeHelpers();

  const a = new THREE.BoxGeometry(1, 1, 1);
  const b = new THREE.BoxGeometry(2, 2, 2);
  const cArrA = new Float32Array(a.attributes.position.count * 3).fill(0.25);
  const cArrB = new Float32Array(b.attributes.position.count * 3).fill(0.75);
  a.setAttribute('color', new THREE.BufferAttribute(cArrA, 3));
  b.setAttribute('color', new THREE.BufferAttribute(cArrB, 3));

  const merged = mergeRigidGeometries([a, b]);
  assert.ok(merged);
  assert.equal(merged.attributes.position.count, a.attributes.position.count + b.attributes.position.count);
  assert.equal(merged.attributes.normal.count, merged.attributes.position.count);
  assert.equal(merged.attributes.uv.count, merged.attributes.position.count);
  assert.equal(merged.attributes.color.count, merged.attributes.position.count);
  assert.equal(merged.index.count, a.index.count + b.index.count);
  assert.equal(merged.attributes.color.getX(0), 0.25);
  assert.equal(merged.attributes.color.getX(a.attributes.position.count), 0.75);
  merged.dispose();

  // Mixed indexed + non-indexed
  const nonIdx = b.toNonIndexed();
  const mixed = mergeRigidGeometries([a, nonIdx]);
  assert.ok(mixed?.index);
  assert.equal(mixed.attributes.position.count, a.attributes.position.count + nonIdx.attributes.position.count);
  assert.equal(mixed.index.count, a.index.count + nonIdx.attributes.position.count);
  mixed.dispose();

  // Pure non-indexed stays non-indexed
  const nonIdxA = a.toNonIndexed();
  const pureNonIdx = mergeRigidGeometries([nonIdxA, nonIdx]);
  assert.ok(pureNonIdx);
  assert.equal(pureNonIdx.index, null);
  assert.equal(pureNonIdx.attributes.position.count, nonIdxA.attributes.position.count + nonIdx.attributes.position.count);
  pureNonIdx.dispose();

  // Incompatible attribute sets safely return null
  const noColor = new THREE.BoxGeometry(1, 1, 1);
  assert.equal(mergeRigidGeometries([a, noColor]), null);
  assert.equal(mergeRigidGeometries([]), null);

  a.dispose(); b.dispose(); nonIdx.dispose(); nonIdxA.dispose(); noColor.dispose();
});

test('mergeStaticHeadgearByMaterial buckets by (material, castShadow, receiveShadow, renderOrder), bakes transforms, preserves shell name, and obeys dispose === 1', async () => {
  const { mergeStaticHeadgearByMaterial } = await loadLifecycleMergeHelpers();

  const group = new THREE.Group();
  group.position.set(1, 2, 3);
  const matA = new THREE.MeshStandardMaterial({ color: 0x3366ff });
  const matB = new THREE.MeshStandardMaterial({ color: 0xff6633 });

  // Bucket 1: 3 meshes sharing matA + castShadow=true + receiveShadow=true + renderOrder=0
  // Including a shared geometry, a nested pivot transform, and a 'shell' mesh name
  const sharedGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const geo2 = new THREE.BoxGeometry(0.1, 0.3, 0.1);
  const m1 = new THREE.Mesh(sharedGeo, matA);
  m1.name = 'part-a';
  m1.castShadow = true; m1.receiveShadow = true; m1.renderOrder = 0;
  m1.position.set(0.5, 0, 0);

  const sub = new THREE.Group();
  sub.position.set(0, 0.4, 0);
  const m2 = new THREE.Mesh(sharedGeo, matA);
  m2.name = 'shell';
  m2.castShadow = true; m2.receiveShadow = true; m2.renderOrder = 0;
  m2.position.set(0, 0.1, 0);
  sub.add(m2);

  const m3 = new THREE.Mesh(geo2, matA);
  m3.name = 'part-c';
  m3.castShadow = true; m3.receiveShadow = true; m3.renderOrder = 0;
  m3.scale.set(-1, 1, 1); // negative determinant mirrored mesh

  // Different castShadow -> must NOT merge with Bucket 1
  const geoNoCast = new THREE.BoxGeometry(0.15, 0.15, 0.15);
  const mNoCast = new THREE.Mesh(geoNoCast, matA);
  mNoCast.name = 'no-cast';
  mNoCast.castShadow = false; mNoCast.receiveShadow = true; mNoCast.renderOrder = 0;

  // Different renderOrder -> must NOT merge with Bucket 1
  const geoOrder = new THREE.BoxGeometry(0.15, 0.15, 0.15);
  const mOrder = new THREE.Mesh(geoOrder, matA);
  mOrder.name = 'order-2';
  mOrder.castShadow = true; mOrder.receiveShadow = true; mOrder.renderOrder = 2;

  // Different material -> must NOT merge with Bucket 1
  const geoMatB = new THREE.BoxGeometry(0.15, 0.15, 0.15);
  const mMatB = new THREE.Mesh(geoMatB, matB);
  mMatB.name = 'mat-b';
  mMatB.castShadow = true; mMatB.receiveShadow = true; mMatB.renderOrder = 0;

  group.add(m1, sub, m3, mNoCast, mOrder, mMatB);

  const origDisposeCounts = new Map();
  for (const g of [sharedGeo, geo2]) {
    g.addEventListener('dispose', () => origDisposeCounts.set(g, (origDisposeCounts.get(g) || 0) + 1));
  }

  let origGroupDisposeCalls = 0;
  group.userData.setInkColor = (c) => { matA.color.set(c); };
  group.userData.dispose = () => {
    origGroupDisposeCalls++;
    group.traverse((o) => o.geometry?.dispose());
    matA.dispose();
    matB.dispose();
  };

  mergeStaticHeadgearByMaterial(group);

  // Replaced original geometries were disposed exactly once via Set (even though sharedGeo was on 2 meshes)
  assert.equal(origDisposeCounts.get(sharedGeo), 1, 'shared original geometry disposed once');
  assert.equal(origDisposeCounts.get(geo2), 1, 'second original geometry disposed once');

  const meshes = [];
  group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  // 3 meshes in Bucket 1 merged to 1 + 3 unmerged meshes = 4 total
  assert.equal(meshes.length, 4);

  const shell = group.children.find((x) => x.name === 'shell');
  assert.ok(shell?.isMesh, 'merged bucket inherits shell name with priority');
  assert.equal(shell.material, matA);
  assert.equal(shell.castShadow, true);
  assert.equal(shell.receiveShadow, true);
  assert.equal(shell.renderOrder, 0);
  assert.equal(shell.geometry.attributes.position.count, sharedGeo.attributes.position.count * 2 + geo2.attributes.position.count);

  // Verify world-space bounding box includes baked m2 at local y = 0.4 + 0.1 = 0.5 (+/- 0.1 -> max y = 0.6)
  shell.geometry.computeBoundingBox();
  assert.ok(Math.abs(shell.geometry.boundingBox.max.y - 0.6) < 1e-5, 'nested sub-group transform baked into group local space');
  assert.ok(Math.abs(shell.geometry.boundingBox.max.x - 0.6) < 1e-5, 'sibling translation baked into group local space');

  // Verify setInkColor still updates shared material
  group.userData.setInkColor('#e637ab');
  assert.equal(shell.material.color.getHex(), 0xe637ab);

  // Verify idempotent dispose === 1 across all live resources
  const resources = new Set();
  group.traverse((o) => {
    if (o.geometry) resources.add(o.geometry);
    if (o.material) resources.add(o.material);
  });
  const liveDisposeCounts = new Map();
  for (const r of resources) {
    r.addEventListener('dispose', () => liveDisposeCounts.set(r, (liveDisposeCounts.get(r) || 0) + 1));
  }

  group.userData.dispose();
  group.userData.dispose();
  assert.equal(origGroupDisposeCalls, 1, 'wrapped dispose is idempotent');
  assert.equal(liveDisposeCounts.size, resources.size, 'every live resource was disposed');
  for (const [r, count] of liveDisposeCounts.entries()) {
    assert.equal(count, 1, `resource ${r.type} disposed exactly once`);
  }
});

test('mergeStaticHeadgearByMaterial disposes merged geometry even when original dispose does not traverse group', async () => {
  const { mergeStaticHeadgearByMaterial } = await loadLifecycleMergeHelpers();

  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const g1 = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const g2 = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  group.add(new THREE.Mesh(g1, mat), new THREE.Mesh(g2, mat));
  // Original dispose only disposes material, not newly added merged geometry
  group.userData.dispose = () => { mat.dispose(); };

  mergeStaticHeadgearByMaterial(group);
  const merged = group.children.find((o) => o.isMesh);
  assert.ok(merged);

  let geoDisposed = 0, matDisposed = 0;
  merged.geometry.addEventListener('dispose', () => geoDisposed++);
  mat.addEventListener('dispose', () => matDisposed++);

  group.userData.dispose();
  group.userData.dispose();
  assert.equal(geoDisposed, 1);
  assert.equal(matDisposed, 1);
});

test('ShadowCache._cullActors invalidates actor shadow mesh cache on LOD, headgear rebuild, warmHeadgear, and weapon swap', () => {
  const adapted = adaptBuildSource('src/core/shadowcache.js', read('inkwave-public/src/core/shadowcache.js'));
  const methodSrc = extractMethod(adapted, 'ShadowCache', '_cullActors');

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 70);
  camera.position.set(0, 9, 18);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  // Place actor far behind the camera so it is always culled
  const root = new THREE.Group();
  const headBone = new THREE.Bone();
  headBone.name = 'head';
  const eyeBone = new THREE.Bone();
  eyeBone.name = 'eyeL';
  headBone.add(eyeBone);

  const handRBone = new THREE.Bone();
  handRBone.name = 'handR';
  const thumbBone = new THREE.Bone();
  thumbBone.name = 'handR_thumb1';
  handRBone.add(thumbBone);

  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  bodyMesh.castShadow = true;

  const headGroupA = new THREE.Group();
  headGroupA.name = 'headgear:test:game';
  const headMeshA = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  headMeshA.castShadow = true;
  headGroupA.add(headMeshA);
  headBone.add(headGroupA);

  const wepGroupA = new THREE.Group();
  const wepMeshA = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  wepMeshA.castShadow = true;
  wepGroupA.add(wepMeshA);
  handRBone.add(wepGroupA);

  root.add(bodyMesh, headBone, handRBone);

  let traverseCount = 0;
  const origTraverse = root.traverse.bind(root);
  root.traverse = (cb) => { traverseCount++; return origTraverse(cb); };

  const actor = {
    character: {
      root,
      lod: { tier: 1 },
      bones: { head: headBone, handR: handRBone },
    },
    pos: new THREE.Vector3(0, 0, 120),
  };

  const G = { actors: [actor], env: null, rig: null };
  const cull = new Function('G', '_pm', '_frustum', '_sphere', '_v', 'return ({' + methodSrc + '})._cullActors;')(
    G, new THREE.Matrix4(), new THREE.Frustum(), new THREE.Sphere(), new THREE.Vector3()
  );
  const self = { stats: {} };

  // 1) Initial cull populates cache
  let skipped = cull.call(self, camera);
  assert.equal(traverseCount, 1);
  assert.equal(skipped.includes(bodyMesh), true);
  assert.equal(skipped.includes(headMeshA), true);
  assert.equal(skipped.includes(wepMeshA), true);
  for (const o of skipped) o.castShadow = true;

  // 2) Unchanged state hits cache (no re-traverse)
  skipped = cull.call(self, camera);
  assert.equal(traverseCount, 1, 'steady state reuses cached shadow mesh list');
  for (const o of skipped) o.castShadow = true;

  // 3) LOD tier change invalidates cache
  const lodMesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  lodMesh.castShadow = true;
  root.add(lodMesh);
  actor.character.lod.tier = 2;
  skipped = cull.call(self, camera);
  assert.equal(traverseCount, 2, 'LOD tier change invalidates cache');
  assert.equal(skipped.includes(lodMesh), true);
  for (const o of skipped) o.castShadow = true;

  // 4) Headgear quality rebuild (replace active headgear group, even with eyeBone first in head.children)
  headBone.remove(headGroupA);
  const headGroupB = new THREE.Group();
  headGroupB.name = 'headgear:test:far';
  const headMeshB = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  headMeshB.castShadow = true;
  headGroupB.add(headMeshB);
  headBone.add(headGroupB);
  skipped = cull.call(self, camera);
  assert.equal(traverseCount, 3, 'headgear replacement invalidates cache despite preceding Bone children');
  assert.equal(skipped.includes(headMeshB), true);
  assert.equal(skipped.includes(headMeshA), false);
  for (const o of skipped) o.castShadow = true;

  // 5) warmHeadgear adds hidden LOD group -> length change invalidates cache
  const headGroupWarm = new THREE.Group();
  headGroupWarm.visible = false;
  const headMeshWarm = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  headMeshWarm.castShadow = true;
  headGroupWarm.add(headMeshWarm);
  headBone.add(headGroupWarm);
  skipped = cull.call(self, camera);
  assert.equal(traverseCount, 4, 'warmHeadgear child addition invalidates cache');
  assert.equal(skipped.includes(headMeshWarm), true);
  for (const o of skipped) o.castShadow = true;

  // 6) Weapon swap (replace non-bone weapon group, even with thumbBone first in handR.children)
  handRBone.remove(wepGroupA);
  const wepGroupB = new THREE.Group();
  const wepMeshB = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  wepMeshB.castShadow = true;
  wepGroupB.add(wepMeshB);
  handRBone.add(wepGroupB);
  skipped = cull.call(self, camera);
  assert.equal(traverseCount, 5, 'weapon swap invalidates cache despite preceding finger Bone children');
  assert.equal(skipped.includes(wepMeshB), true);
  assert.equal(skipped.includes(wepMeshA), false);
  for (const o of skipped) o.castShadow = true;

  // Cleanup
  for (const m of [bodyMesh, headMeshA, headMeshB, headMeshWarm, wepMeshA, wepMeshB, lodMesh]) {
    m.geometry.dispose();
    m.material.dispose();
  }
});

if (typeof vm.SourceTextModule === 'function') {
  test('production Character + headgear lifecycle integration passes merge, setColor, and dispose === 1 for all 8 headgears', async () => {
    const { fixture } = await import('./source-fixture.mjs');
    const api = await fixture({
      productionComposition: true,
      includeCharacter: true,
      extraExports: `export { headgearState, warmHeadgear } from './patches/local-quality/headgear/lifecycle.mjs';`,
    });
    api.G.settings = { quality: 'high' };
    for (const hat of [4, 5, 6, 7, 8, 9, 10, 11]) {
      const c = new api.Character({
        name: 'merge-int-' + hat,
        sourceMotion: false,
        isLocal: true,
        style: { hat, hair: 0, skin: 2, outfit: 0, eyes: 0 },
      });
      c.onEvent = null;
      api.warmHeadgear(c);
      c.setColor('#e637ab');
      const all = api.headgearState(c).groups.map((x) => x.group);
      const resources = new Set();
      for (const g of all) {
        g.traverse((o) => {
          if (o.geometry) resources.add(o.geometry);
          for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
            resources.add(m);
            for (const v of Object.values(m)) if (v?.isTexture) resources.add(v);
          }
        });
      }
      const events = new Map();
      for (const r of resources) r.addEventListener('dispose', () => events.set(r, (events.get(r) || 0) + 1));
      c.dispose();
      c.dispose();
      assert.equal(api.headgearState(c), null);
      assert.equal(events.size, resources.size, `hat ${hat} disposed every resource`);
      for (const n of events.values()) assert.equal(n, 1, `hat ${hat} disposed each resource once`);
    }
  });
}
