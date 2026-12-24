import test from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadNative } from './prop-retention-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
function moduleBody(code) {
  const edits = parse(code, {ecmaVersion:'latest',sourceType:'module'}).body.flatMap(node =>
    node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' ? [[node.start,node.end]] :
    node.type === 'ExportNamedDeclaration' ? [[node.start,node.declaration?.start ?? node.end]] : []);
  for (const [start,end] of edits.reverse()) code=code.slice(0,start)+code.slice(end);
  return code;
}
const { THREE, G, SRC, PropKit, dressingFor } = await loadNative(true);
const helpers = await import(pathToFileURL(SRC + 'src/world/render-bounds.js'));
const { shareExactVertices } = await import(new URL('../exact-vertex-share.mjs', import.meta.url).href);
const experiment = await import('./fixtures/static-source-batches.mjs');
const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
const { PLAYER } = await import(pathToFileURL(SRC + 'src/config.js'));
const original = fs.readFileSync(SRC + 'src/world/environment.js', 'utf8');
function environment(patched, trial = false, production = false) {
  let code = patched ? adaptBuildSource('src/world/environment.js', original, {touchMenuContextStability:production}) : original;
  // The rejected trial partitions the raw merged buffers, before vertex sharing.
  if (trial) code = experiment.adaptStaticDrawCounterfactual(code.replace(/shareExactVertices\((mergeGeometries\(\w+\))\)/g, '$1'));
  const params = { ...helpers, shareExactVertices, createStaticDrawBatches: experiment.createStaticDrawBatches };
  const E = new Function('THREE', 'mergeGeometries', 'PLAYER', 'G', ...Object.keys(params),
    moduleBody(code) + '\nreturn Environment;')(THREE, mergeGeometries, PLAYER, G, ...Object.values(params));
  const env = Object.create(E.prototype);
  Object.assign(env, { root: new THREE.Group(), bounds: { minX: -25, maxX: 25, minZ: -44, maxZ: 44 },
    footprint: [{ minX: -25, maxX: 25, minZ: -44, maxZ: 44, cx: 0, cz: 0, hx: 25, hz: 44, aligned: true }],
    time: 0, moored: [], _foamShapes: [], _buildFoamField() {}, lhBeam: new THREE.Object3D() });
  env._initUniforms(); env._buildScenery(); env._buildLife(); return env;
}
// A later reviewed owner keeps the far terrain indexed instead of expanding it;
// rendered vertices are compared in their expanded (non-indexed) form.
function bufferSnapshot(source) {
  const geo = source.index ? source.toNonIndexed() : source;
  return Object.fromEntries([...Object.entries(geo.attributes).map(([key, attr]) => [key, Buffer.from(attr.array.buffer, attr.array.byteOffset, attr.array.byteLength)]),
    ['index', geo.index ? Buffer.from(geo.index.array.buffer, geo.index.array.byteOffset, geo.index.array.byteLength) : null]]);
}
// Node's diff of ~1.6 MB Buffers exhausts CI runner memory before reporting
// (shard killed with a shutdown signal); report only the differing keys.
function sameBuffers(actual, expected, label = 'geometry') {
  if (isDeepStrictEqual(actual, expected)) return;
  const keys = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].filter(k => !isDeepStrictEqual(actual[k], expected[k]));
  assert.fail(`${label}: buffers differ in ${keys.map(k => `${k} (${actual[k]?.length}/${expected[k]?.length} bytes)`).join(', ')}`);
}
function verifyNativeChildren(root, original, viewCount = 0) {
  const children = root.children.slice(viewCount);
  assert.equal(children.length, original.children.length, 'native scenery children survive partitioning');
  for (let i = 0; i < children.length; i++) {
    const child = children[i], before = original.children[i];
    assert.equal(child.name, before.name);
    assert.equal(child.isInstancedMesh, before.isInstancedMesh);
    assert.equal(child.count, before.count);
    sameBuffers(bufferSnapshot(child.geometry), bufferSnapshot(before.geometry), child.name);
    assert.deepEqual(child.position.toArray(), before.position.toArray());
    assert.deepEqual(child.quaternion.toArray(), before.quaternion.toArray());
    assert.deepEqual(child.scale.toArray(), before.scale.toArray());
    assert.deepEqual(child.instanceMatrix?.array, before.instanceMatrix?.array);
    assert.deepEqual(child.instanceColor?.array, before.instanceColor?.array);
    assert.equal(child.material, root.material, 'native child retains its parent material owner');
    if (child.name === 'FarScenery:containers') {
      // The later reviewed static-container owner enables culling with an
      // aggregate sphere. Preserve the original buffers and instances above,
      // and verify every transformed vertex against that actual sphere.
      assert.equal(child.isInstancedMesh, true);
      assert.equal(before.frustumCulled, false);
      assert.equal(child.frustumCulled, true);
      assertVerticesEnclosed(child, 0);
    } else assert.equal(child.frustumCulled, before.frustumCulled);
    assert.equal(child.children.length, before.children.length);
  }
}
function verifyRanges(root, original) {
  const viewCount = root.isGroup ? root.children.length - original.children.length : 0;
  verifyNativeChildren(root, original, viewCount);
  if (!root.isGroup) return 1;
  assert.equal(viewCount, 4, 'partitioned source has exactly four draw views');
  let start = 0;
  for (const child of root.children.slice(0, viewCount)) {
    assert.equal(child.geometry.index, root.geometry.index);
    assert.equal(child.geometry.drawRange.start, start);
    start += child.geometry.drawRange.count;
    assert.equal(child.geometry.drawRange.count % 3, 0);
    for (const key of Object.keys(root.geometry.attributes)) assert.equal(child.geometry.attributes[key], root.geometry.attributes[key]);
    assert.equal(child.boundingSphere, root.geometry.boundingSphere, 'same original renderer sort centre');
  }
  assert.equal(start, root.geometry.index?.count ?? root.geometry.attributes.position.count);
  return viewCount;
}
function assertVerticesEnclosed(mesh, time, kind = '') {
  const p = mesh.geometry.attributes.position, matrix = new THREE.Matrix4(), v = new THREE.Vector3();
  const phase = mesh.geometry.attributes.aPhase, flex = mesh.geometry.attributes.flex, wave = mesh.geometry.attributes.wave;
  for (let instance = 0; instance < mesh.count; instance++) {
    mesh.getMatrixAt(instance, matrix);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      if (kind === 'gull') {
        const side = Math.abs(v.x), ph = phase.getX(instance);
        const x = Math.min(1, Math.max(0, (Math.sin(time * .55 + ph * 17) + .3) / .9));
        const glide = .35 + .65 * x * x * (3 - 2 * x);
        const a = Math.min(1, Math.max(0, (side - .08) / .27));
        v.y += Math.sin(time * 8.5 + ph * 6.2831) * glide * side * .62 * a * a * (3 - 2 * a);
        v.y -= .12 * side * side;
      } else if (flex) {
        const e = matrix.elements, ph = e[12] * .83 + e[14] * .61 + e[13] * .37;
        v.z += flex.getX(i) * wave.getZ(i) * (Math.sin(time * wave.getX(i) + ph + v.x * wave.getY(i)) + .35 * Math.sin(time * wave.getX(i) * 2.3 + ph * 1.7 + v.y * 3));
      }
      v.applyMatrix4(matrix);
      assert.ok(mesh.boundingSphere.containsPoint(v), JSON.stringify({name:mesh.name,time,instance,i,v:v.toArray(),sphere:mesh.boundingSphere,matrix:matrix.elements,flex:flex?.getX(i),wave:wave&&[wave.getX(i),wave.getY(i),wave.getZ(i)]}));
    }
  }
}

test('real scenery preserves source bytes/RNG; the rejected static trial alone creates bounded shared-buffer views', t => {
  const before = environment(false), after = environment(true), trial = environment(true, true), counts = {};
  for (const name of ['terrain', 'staticScenery', 'city']) {
    sameBuffers(bufferSnapshot(after[name].geometry), bufferSnapshot(before[name].geometry), name);
    sameBuffers(bufferSnapshot(trial[name].geometry), bufferSnapshot(before[name].geometry), 'trial '+name);
    verifyNativeChildren(after[name], before[name]);
    counts[name] = verifyRanges(trial[name], before[name]);
    assert.equal(after[name].isMesh,true,'production retains its original material bucket');
    assert.equal(after[name].isGroup,undefined,'rejected static partitions never enter production');
    const g = after[name].geometry;g.computeBoundingSphere();
    const n = g.index?.count ?? g.attributes.position.count, radii = [];
    for (let k = 0; k < 4; k++) {
      const b = new THREE.Box3(), v = new THREE.Vector3();
      for (let i = Math.floor(n / 3 * k / 4) * 3; i < Math.floor(n / 3 * (k + 1) / 4) * 3; i++) b.expandByPoint(v.fromBufferAttribute(g.attributes.position, g.index ? g.index.getX(i) : i));
      radii.push(b.getBoundingSphere(new THREE.Sphere()).radius / g.boundingSphere.radius);
    }
    counts[name] = { draws: counts[name], radii };
  }
  assert.deepEqual(after.trees.instanceMatrix.array, before.trees.instanceMatrix.array);
  assert.deepEqual(after.trees.instanceColor.array, before.trees.instanceColor.array);
  assert.equal(after.trees.frustumCulled, true);
  for (const time of [-1e5, 0, .1, 1, 20, 100, 1e6]) {
    before.time = after.time = time; before._animate(); after._animate();
    for (const [key, kind] of [['sailInst', 'sail'], ['buoyInst', 'buoy'], ['gullInst', 'gull']]) {
      assert.deepEqual(after[key].instanceMatrix.array, before[key].instanceMatrix.array);
      assert.equal(after[key].frustumCulled, true); assertVerticesEnclosed(after[key], time, kind);
    }
  }
  t.diagnostic(JSON.stringify(counts));
});

test('real PropKit motion and cloth envelopes enclose every shader-deformed vertex; repeated blink values stay clean', t => {
  const kit = new PropKit(new THREE.Scene());
  for (const [type, opts] of [['acunit', {}], ['acunit', { variant: 1 }], ['vent', { variant: 1 }], ['banner', {}], ['bunting', {}], ['speaker', {}], ['buoy', {}]])
    kit.add(type, { pos: [3, 2, -5], rotY: .7, scale: 1.3, ...opts });
  kit.build(); assert.ok(kit._inst.some(m => m.userData.axis)); assert.ok(kit._inst.some(m => m.userData.cloth));
  for (const time of [-10000, 0, .2, .7, 1, 10, 1e6]) {
    kit.update(1 / 60, time);
    for (const mesh of kit._inst) {
      const flex = mesh.geometry.attributes.flex;
      if (flex && !Array.from(flex.array).every(Number.isFinite)) {
        assert.equal(mesh.frustumCulled, false, 'native nonfinite flag shader data retains its uncullable fallback');
        continue;
      }
      assert.equal(mesh.frustumCulled, true); assertVerticesEnclosed(mesh, time);
    }
  }
  const blink = kit._inst.find(m => m.userData.blink); assert.ok(blink);
  kit.update(0, .2); const version = blink.instanceColor.version, values = blink.instanceColor.array.slice();
  kit.update(0, .2); assert.equal(blink.instanceColor.version, version); assert.deepEqual(blink.instanceColor.array, values);
  t.diagnostic(JSON.stringify({ kinds: kit._inst.map(m => m.name), dirtyVersion: version })); kit.dispose();
});

test('range policy keeps transparent, small and spatially unhelpful buckets as one mesh', () => {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  assert.equal(experiment.createStaticDrawBatches(geo, new THREE.MeshBasicMaterial()).isMesh, true);
  const big = new THREE.SphereGeometry(3, 64, 32);
  assert.equal(experiment.createStaticDrawBatches(big, new THREE.MeshBasicMaterial({ transparent: true })).isMesh, true);
});

test('module fixture removes only parsed import/export syntax and preserves implementation text',()=>{
  const code="import {\n remote\n} from './remote.js';\nexport { prewarmWaveTexture } from './wave-prewarm.js';\nexport * from './another.js';\nexport const text = 'export remains literal';\nexport class Environment { value() { return text; } }\nexport { text as alias };";
  const body=moduleBody(code); const E=new Function(body+'\nreturn Environment;')();
  assert.equal(new E().value(),'export remains literal');
  assert.ok(body.includes("class Environment { value() { return text; } }"));
  assert.throws(()=>new Function(code.replace(/^import .*;$/gm,'').replaceAll('export ','')),SyntaxError);
});


// The later directional terrain owner changes draw grouping, not source triangles.
// Verify the actual production mesh tree against the independently tested unsplit
// geometry, preserving winding and exact bytes of every vertex attribute.
test('production directional terrain partitions preserve all triangle attributes and culling bounds',()=>{
  const before=environment(true),after=environment(true,false,true);
  const names=Object.keys(before.terrain.geometry.attributes).sort();
  const signatures=(meshes)=>{
    const rows=[];
    for(const mesh of meshes){
      const g=mesh.geometry;
      assert.deepEqual(Object.keys(g.attributes).sort(),names);
      const attrs=names.map(name=>{
        const a=g.attributes[name],b=before.terrain.geometry.attributes[name];
        assert.equal(a.itemSize,b.itemSize);assert.equal(a.normalized,b.normalized);
        assert.equal(a.array.constructor.name,b.array.constructor.name);
        return {size:a.itemSize*a.array.BYTES_PER_ELEMENT,bytes:Buffer.from(a.array.buffer,a.array.byteOffset,a.array.byteLength)};
      });
      const n=g.index?.count??g.attributes.position.count;
      assert.equal(n%3,0);
      const stride=attrs.reduce((sum,a)=>sum+a.size,0);
      const row=Buffer.alloc(3*stride);
      for(let i=0;i<n;i+=3){
        let offset=0;
        for(let j=0;j<3;j++){
          const v=g.index?g.index.getX(i+j):i+j;
          for(const a of attrs){a.bytes.copy(row,offset,v*a.size,(v+1)*a.size);offset+=a.size;}
        }
        rows.push(row.toString('base64'));
      }
    }
    return rows.sort();
  };
  const parts=[];
  after.terrain.traverse(o=>{if(o.isMesh)parts.push(o);});
  assert.ok(parts.length>1&&parts.length<=4,'actual production terrain partitions');
  for(const mesh of parts){
    assert.equal(mesh.material,after.terrain.material);
    assert.equal(mesh.frustumCulled,true);
    assert.equal(mesh.renderOrder,.25);
    const sphere=mesh.geometry.boundingSphere;
    assert.ok(sphere);
    const p=mesh.geometry.attributes.position,v=new THREE.Vector3();
    for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);assert.ok(sphere.containsPoint(v),'culling sphere encloses vertex');}
    assert.deepEqual(mesh.position.toArray(),[0,0,0]);
    assert.deepEqual(mesh.quaternion.toArray(),[0,0,0,1]);
    assert.deepEqual(mesh.scale.toArray(),[1,1,1]);
  }
  const actual=signatures(parts),expected=signatures([before.terrain]);
  assert.equal(actual.length,expected.length);
  assert.ok(actual.every((row,i)=>row===expected[i]),'complete oriented triangle multiset matches exact attribute bytes');
  for(const e of [before,after])e.root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
});
