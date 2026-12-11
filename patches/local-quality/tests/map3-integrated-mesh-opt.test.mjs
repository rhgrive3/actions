import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const extraExports = `
  export { createMap3Art, map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
  export { MAP3_LAYOUTS } from './inkwave-public/src/world/stages/map3-layout.js';
`;

function geometryMetrics(art) {
  let vertices = 0, bytes = 0;
  for (const mesh of art.group.children) {
    const g = mesh.geometry, p = g.attributes.position.array;
    const sphere = g.boundingSphere, box = g.boundingBox;
    assert.ok(sphere && box && Number.isFinite(sphere.radius) && sphere.radius >= 0);
    vertices += g.attributes.position.count;
    bytes += g.index.array.byteLength;
    for (const a of Object.values(g.attributes)) {
      bytes += a.array.byteLength;
      for (const n of a.array) assert.ok(Number.isFinite(n), mesh.name);
    }
    for (const index of g.index.array) assert.ok(index < g.attributes.position.count, mesh.name);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i+1], z = p[i+2];
      assert.ok(x >= box.min.x && x <= box.max.x && y >= box.min.y && y <= box.max.y && z >= box.min.z && z <= box.max.z, mesh.name + ': box');
      assert.ok(Math.hypot(x-sphere.center.x,y-sphere.center.y,z-sphere.center.z) <= sphere.radius+1e-4, mesh.name + ': sphere');
    }
  }
  return { triangles: art.stats.triangles, draws: art.stats.draws, vertices, bytes };
}

for (const productionComposition of [false, true]) {
  test(`MAP3 integrated mesh optimization: both stages, both qualities, production=${productionComposition}`, async () => {
    let seed = 42, calls = 0;
    const random = () => { calls++; seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
    const f = await fixture({ productionComposition, extraExports, vmMathRandom: random });
    f.G.settings = null;
    for (const stage of ['tidewater','kelpline']) {
      const layout = f.MAP3_LAYOUTS[stage];
      const colliders = JSON.stringify(f.map3ArtColliders(layout));
      for (const quality of ['high','low']) {
        const measurements = [];
        for (const optimizeMeshes of [false,true]) {
          const scene = new f.THREE.Scene();
          calls = 0; seed = 42;
          const art = f.createMap3Art(scene,{ layout },{ quality,optimizeMeshes });
          try {
            measurements.push({ ...geometryMetrics(art), calls, seed });
            assert.equal(JSON.stringify(f.map3ArtColliders(layout)),colliders);
          } finally { art.dispose(); }
        }
        const [baseline,candidate] = measurements;
        const label = stage + '/' + quality;
        assert.equal(candidate.calls,baseline.calls,label + ': UUID random consumption');
        assert.equal(candidate.seed,baseline.seed,label + ': PRNG state');
        assert.equal(candidate.draws,baseline.draws,label + ': draw calls');
        assert.ok(candidate.triangles < baseline.triangles,label + ': triangles');
        assert.ok(candidate.vertices < baseline.vertices,label + ': vertices');
        assert.ok(candidate.bytes < baseline.bytes,label + ': buffer bytes');
      }
    }
  });
}

async function loadPrimitiveInternals() {
  const root = fileURLToPath(new URL('../../../inkwave-public/', import.meta.url));
  const target = path.join(root,'src/world/stages/map3-art.js');
  const context = vm.createContext({ console });
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    let source = fs.readFileSync(file,'utf8');
    if (file === target) source += '\nexport { compactCylinderCaps, dedupCompactGeometry, buildAdaptiveTubeGeometry };\n';
    const mod = new vm.SourceTextModule(source,{context,identifier:file});
    modules.set(file,mod);
    return mod;
  }
  const entry = new vm.SourceTextModule(
    "export * as THREE from 'three'; export { compactCylinderCaps, dedupCompactGeometry, buildAdaptiveTubeGeometry } from './src/world/stages/map3-art.js';",
    {context,identifier:path.join(root,'mesh-opt-test-entry.js')});
  await entry.link((specifier,importer)=>load(specifier==='three'
    ? path.join(root,'vendor/three/build/three.module.js')
    : specifier.startsWith('three/addons/')
      ? path.join(root,'vendor/three/jsm',specifier.slice('three/addons/'.length))
      : path.resolve(path.dirname(importer.identifier),specifier)));
  await entry.evaluate();
  return entry.namespace;
}

test('cap triangulation preserves actual Three.js rim attributes, area, UV and winding',async()=>{
  const {THREE,compactCylinderCaps}=await loadPrimitiveInternals();
  const g=new THREE.CylinderGeometry(1,1,1,12),old=g.clone();
  function area(geometry) {
    const {position,uv}=geometry.attributes,idx=geometry.index.array;
    return Array.from(geometry.groups.slice(1),group=>{
      let sum=0;
      for(let i=group.start;i<group.start+group.count;i+=3) {
        const a=new THREE.Vector3().fromBufferAttribute(position,idx[i]);
        const b=new THREE.Vector3().fromBufferAttribute(position,idx[i+1]);
        const c=new THREE.Vector3().fromBufferAttribute(position,idx[i+2]);
        const n=b.sub(a).cross(c.sub(a)),sign=group.materialIndex===1?1:-1;
        assert.ok(n.y*sign>0);
        sum+=n.length()/2;
        for(let j=0;j<3;j++) {
          const k=idx[i+j];
          assert.ok(Math.abs(uv.getX(k)-(.5+.5*position.getZ(k)))<1e-6);
          assert.ok(Math.abs(uv.getY(k)-(.5+.5*position.getX(k)*sign))<1e-6);
        }
      }
      return sum;
    });
  }
  const expected=area(old);
  compactCylinderCaps(g);
  assert.equal(g.index.count,old.index.count-12);
  assert.ok(area(g).every((n,i)=>Math.abs(n-expected[i])<1e-6));
  for(const key of Object.keys(old.attributes)) {
    assert.ok(old.attributes[key].array.every((n,i)=>Object.is(n,g.attributes[key].array[i])),key);
  }
  g.dispose();old.dispose();
});

test('exact attribute compaction preserves expanded triangle order and conservatively retains bounds',async()=>{
  const {THREE,dedupCompactGeometry}=await loadPrimitiveInternals();
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,0,0,0,3,3,3],3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(Array.from({length:5},()=>[0,0,1]).flat(),3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1,0,0,1,1],2));
  g.setAttribute('color',new THREE.Float32BufferAttribute(Array(15).fill(1),3));
  g.setIndex([0,1,2,3,2,1]);g.computeBoundingSphere();g.computeBoundingBox();
  const radius=g.boundingSphere.radius,box=JSON.stringify(g.boundingBox);
  const stream=()=>Array.from(g.index.array,i=>Object.values(g.attributes).flatMap(a=>Array.from(a.array.slice(i*a.itemSize,(i+1)*a.itemSize))));
  const before=JSON.stringify(stream());
  dedupCompactGeometry(g);
  assert.equal(g.attributes.position.count,3);
  assert.equal(JSON.stringify(stream()),before);
  assert.equal(g.boundingSphere.radius,radius);
  assert.equal(JSON.stringify(g.boundingBox),box);
  g.dispose();
});

test('adaptive curve accepts a straight reduced tube and falls back when the error or savings gate fails',async()=>{
  const {THREE,buildAdaptiveTubeGeometry}=await loadPrimitiveInternals();
  const v=(x,y)=>new THREE.Vector3(x,y,0);
  const straight=new THREE.CatmullRomCurve3([v(0,0),v(1,0),v(2,0)]);
  const g=buildAdaptiveTubeGeometry(straight,.1,6,{legacySegments:9});
  assert.ok(g);
  assert.equal(g.index.count/3,48);g.dispose();
  assert.equal(buildAdaptiveTubeGeometry(straight,.1,6,{legacySegments:4}),null);
  const sharp=new THREE.CatmullRomCurve3([v(0,0),v(.001,1),v(1,1),v(1,.01)]);
  assert.equal(buildAdaptiveTubeGeometry(sharp,.1,6,{maxDepth:0,maxError:1e-8,legacySegments:100}),null);
});
