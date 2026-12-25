import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNativeInkPose,nativeInkPoseKey} from '../runtime/native-work.mjs';
function assertPoseLogical(out,plain,rebuilt){
 const p=out.userData.nativeInkLogicalPose;
 assert.ok(p&&!p.dense,'bounded test uses compact source-world palette');
 assert.equal(rebuilt.userData.nativeInkLogicalPose,p,'repack reuses the same immutable texture');
 const walls=out.getAttribute('nativeWall').array, stored=plain.getAttribute('nativeWall').array;
 assert.deepEqual(Array.from(walls,v=>v%2),Array.from(stored),'wall strata remain unchanged');
 assert.deepEqual(rebuilt.getAttribute('nativeWall').array,walls,'repack keeps exact palette references');
 const source=plain.getAttribute('position').array,raster=out.getAttribute('position').array;
 const pix=p.texture.image.data;let corrected=0;
 for(let v=0;v<walls.length;v++){
  const c=(walls[v]>>1)*4;
  if(c)corrected++;
  for(let k=0;k<3;k++)assert.equal(
   !c?raster[v*3+k]:pix[c+3]?pix[c+k]:Math.fround(raster[v*3+k]-pix[c+k]),source[v*3+k]);
 }
 assert.ok(corrected>0);
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { unpackFaces } from '../../native-stages/runtime/prebuilt-format.mjs';

// Scorch Gorge (Vss_Yunohana) converted data. Git LFS pointers in a checkout
// without `git lfs pull` are not real arrays, so the test then skips.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DIR = path.join(ROOT, 'native-prebuilt/scorch');
const record = (() => { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'stage.json'), 'utf8')); } catch { return null; } })();
const TYPES = { Float32Array, Float64Array, Int32Array, Uint32Array, Uint8Array, Uint16Array, Int8Array, Int16Array };
function loadStage() {
  const data = { ...record.extra, manifest: structuredClone(record.manifest) };
  for (const [name, spec] of Object.entries(record.arrays)) {
    const parts = spec.chunks.map(c => fs.readFileSync(path.join(DIR, c.file)));
    const b = Buffer.concat(parts), T = TYPES[spec.type];
    data[name] = new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    assert.equal(data[name].length, spec.length, name);
  }
  data.manifest.faces = unpackFaces(data.faceF64, data.faceI32, data.faceTriangleOffsets, data.faceTriangles);
  for (const k of ['faceF64', 'faceI32', 'faceTriangleOffsets', 'faceTriangles']) delete data[k];
  return data;
}
const ready = !!record?.arrays && fs.statSync(path.join(DIR, 'vertices.0.bin')).size > 1024;


test('display-only decals on paintable surfaces are drawn under the ink overlay; every triangle is kept once', { skip: !ready }, async () => {
  const f = await fixture({ fullRuntime: true, extraExports: `
    export { NativeLevel } from './patches/native-stages/runtime/native-level.mjs';
    export { nativeDisplay } from './patches/native-stages/runtime/native-render.mjs';` });
  const data = loadStage(), level = new f.NativeLevel(data), objects = data.manifest.objects;
  const marked = objects.filter(o => o.inkUnderlayMask);
  assert.ok(['WarningTape', 'Graffiti'].every(k => marked.some(o => o.name.includes(k))), 'tape and graffiti decals are found: ' + marked.map(o => o.name));
  // Physical covers standing off their surface keep their opaque pass.
  for (const name of ['YunohanaLight_cp']) assert.ok(!marked.some(o => o.name.includes(name)), name);
  for (const o of objects) if ((o.collidable && o.paintable) || o.background || o.glass) assert.equal(o.inkUnderlayMask ?? null, null, 'paintable/background/glass objects keep their pass');
  // Thin non-paintable floor plates: physics lets players swim over them, so the ink below must cover them.
  const trims = marked.filter(o => o.collidable);
  assert.ok(trims.some(o => /MetalPlatform_np/i.test(o.material)), 'the spawn-side steel trims take the ink overlay: ' + trims.map(o => o.material));
  // Each marked triangle lies within 1.5 cm in front of a paintable, same-facing source triangle.
  const V = data.vertices, I = data.indices, w = level.triangleWorld, T = f.THREE;
  let checked = 0, area = 0;
  const trimTriangles = [];
  for (const o of marked) for (let t = 0; t < o.inkUnderlayMask.length && checked < 400; t++) {
    if (!o.inkUnderlayMask[t]) continue;
    if (o.collidable) { trimTriangles.push([o, t]); continue; }
    const p = k => new T.Vector3(V[(o.vo + I[o.io + t * 3 + k]) * 8], V[(o.vo + I[o.io + t * 3 + k]) * 8 + 1], V[(o.vo + I[o.io + t * 3 + k]) * 8 + 2]);
    const a = p(0), b = p(1), c = p(2), n = new T.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
    area += n.length() / 2; n.normalize();
    const centre = a.clone().add(b).add(c).multiplyScalar(1 / 3);
    const hits = [1, -1].map(s => w.ray(centre.clone().addScaledVector(n, .002 * s), n.clone().multiplyScalar(-s), .017)).filter(h => h && data.triangleFace[h.triangle] >= 0);
    assert.ok(hits.length > 0, 'a paintable surface lies just behind'); checked++;
  }
  // Every marked trim triangle faces up and has an inkable floor within the swim depth.
  const down = new T.Vector3(0, -1, 0), samples = [[1/3, 1/3, 1/3], [2/3, 1/6, 1/6], [1/6, 2/3, 1/6], [1/6, 1/6, 2/3]];
  for (const [o, t] of trimTriangles) {
    const at = k => (o.vo + I[o.io + t * 3 + k]) * 8, hit = samples.some(w3 => {
      const q = new T.Vector3(); for (let k = 0; k < 3; k++) q.add(new T.Vector3(V[at(k)], V[at(k) + 1], V[at(k) + 2]).multiplyScalar(w3[k]));
      const h = w.ray(q.setY(q.y - .001), down, .066, { minNormalY: .68 }); return h && data.triangleFace[h.triangle] >= 0;
    });
    assert.ok(hit, `${o.material} triangle ${t} has paint within 6.5 cm`);
    assert.ok(V[at(0) + 4] + V[at(1) + 4] + V[at(2) + 4] > 0, 'undersides keep their pass');
  }
  assert.ok(trimTriangles.length > 0);
  const display = f.nativeDisplay(data, new Map(), 'balanced');
  try {
    let under = 0, total = 0;
    for (const mesh of display.group.children) {
      const count = mesh.geometry.index.count;
      total += count;
      if (mesh.userData.nativeInkUnderlay) {
        under += count;
        assert.equal(mesh.material.depthWrite, false); assert.equal(mesh.renderOrder, 1); // Flat decals cast nothing; a physical plate keeps its shadow.
        if (!mesh.userData.nativeObject.collidable) assert.equal(mesh.castShadow, false);
      } else {
        // Every other stage mesh stays before the underlays; opaque ones run arena, scenery, cut-outs.
        const { transparent, alphaTest } = mesh.material;
        assert.equal(mesh.renderOrder, transparent ? 0 : alphaTest > 0 ? .1875 : mesh.userData.nativeObject.background ? .125 : 0);
      }
    }
    const zfRemoved = (display.group.userData.nativeZFightingMetrics?.dedupTrianglesRemoved || 0) * 3;
    const expected = objects.filter(o => o.active).reduce((n, o) => n + o.ic, 0) - zfRemoved;
    const masked = marked.reduce((n, o) => n + o.inkUnderlayMask.reduce((m, v) => m + v, 0) * 3, 0);
    assert.equal(total, expected, 'no triangle is lost or duplicated');
    assert.equal(under, masked);
    console.log(JSON.stringify({ objects: marked.map(o => o.name.replace(/^Fld_Yunohana_/, '').slice(0, 32)), underTriangles: under / 3, sampledArea: +area.toFixed(1) }));
  } finally { display.dispose(); }
});

test('a stage without source triangles skips decal classification (empty BVH)', async () => {
  const f = await fixture({ fullRuntime: true, extraExports: `
    export { NativeLevel } from './patches/native-stages/runtime/native-level.mjs';` });
  // The shape the native recovery QA prepares: one display-only triangle, no collision.
  const manifest = { schema: 1, id: 'empty', bounds: { minX: -4, maxX: 4, minZ: -4, maxZ: 4 }, spawnPads: [[-3, 1, 0], [3, 1, 0]], spawnBarrier: 0, faces: [], gridCells: 0,
    geometry: { vertices: 3, triangles: 1, collisionTriangles: 0 },
    objects: [{ name: 'prepared-triangle', active: true, collidable: false, material: 'test', vo: 0, vc: 3, io: 0, ic: 3 }], materials: { test: { tint: '#3987df' } } };
  const data = { manifest, vertices: new Float32Array([-2,0,-2,0,1,0,0,0,2,0,-2,0,1,0,1,0,0,0,2,0,1,0,.5,1]), indices: new Uint32Array([0,1,2]),
    triangles: new Float32Array(), normals: new Float32Array(), flags: new Uint32Array(), objectIds: new Uint32Array(), nodes: new Float32Array([-4,0,-4,4,0,4,0,0]),
    order: new Uint32Array(), triangleFace: new Int32Array(), mask: new Uint8Array() };
  const level = new f.NativeLevel(data);
  assert.equal(level.native, true);
  assert.equal(manifest.objects[0].inkUnderlayMask ?? null, null);
});


test('paint render follows an exact same-owner floor triangle through the display-only normal bias', async () => {
  const f = await fixture({ fullRuntime: true, extraExports: `
    export { nativeDisplay, nativeInkGeometry } from './patches/native-stages/runtime/native-render.mjs';
    export { NativeLevel } from './patches/native-stages/runtime/native-level.mjs';
    export { NativeInkMesh } from './patches/native-stages/runtime/native-ink-chunks.mjs';
    export { updatePaintQuality } from './patches/local-quality/world-quality.mjs';` });
  const T = f.THREE, bounds = [[-2,0,-2],[2,0,2]], positions = [-2,0,-2,-2,0,2,2,0,-2];
  const objects = ['Fld_Upland03_grassSoil_1__GroundGrassBase','ordinary-floor'].map((name,i) => ({
    name, material:'concrete', alpha:true, collidable:true, paintable:true, active:true, bounds, vo:i*3, vc:3, io:i*3, ic:3,
  }));
  const interleaved = [];
  for (const _ of objects) for (let i=0; i<9; i+=3) interleaved.push(...positions.slice(i,i+3),0,1,0,0,0);
  const data = { manifest:{id:'inkblot',bounds:{minX:-4,maxX:4,minZ:-4,maxZ:4},objects,materials:{concrete:{tint:'#829296'}}},
    vertices:Float32Array.from(interleaved),indices:new Uint32Array([0,1,2,0,1,2]),
    triangles:Float32Array.from([...positions,...positions,...positions]),
    objectIds:new Int32Array([0,1,0]),
  };
  const atlas = {x:0,y:0,pad:2,ppm:8};
  const faces = [0,1,2].map(i => ({id:i,turf:i!==2,wall:i===2,triangles:[i],atlas,su:4,sv:4,
    origin:new T.Vector3(-2,0,-2),u:new T.Vector3(1,0,0),v:new T.Vector3(0,0,1),n:new T.Vector3(0,1,0)}));
  const level=Object.assign(Object.create(f.NativeLevel.prototype),{native:true,faces,data});
  const paint={level,paintFaces:faces,size:2048,ppm:8,grid:new Uint8Array([1,0,0]),counts:[1,0],_pushQuad(){},clear(){},
    _layout(ppm){this.ppm=ppm;for(const face of faces)face.atlas={x:11+face.id*64,y:7,pad:4,ppm};}};
  level.nativePaint=paint;
  const ordinary = f.nativeDisplay(data,new Map(),'low');
  const display = f.nativeDisplay(data,new Map(),'low',{captureInkDisplayPositions:true});
  const base = f.nativeInkGeometry(level,paint);
  const candidate = await f.nativeInkGeometry.create(level,paint,{
    inkDisplayPositions:display.takeInkDisplayPositions(),retainInkRasterPositions:true,
  });
  const material=new T.MeshBasicMaterial(),mesh=new f.NativeInkMesh(candidate,material,16,{willBindPaint:true});
  const game={levelMesh:mesh,paint};
  mesh.bindPaint(paint,{knownEmpty:true});
  paint._pushQuad(faces[0],.1,3,.1,3);
  try {
    assert.equal(ordinary.takeInkDisplayPositions(),null,'no extra position data for a display-only rebuild');
    assert.equal(display.takeInkDisplayPositions(),null,'temporary mapping has a single consumer');
    const before=base.getAttribute('position').array, after=candidate.getAttribute('position').array;
    const surface=display.group.children.find(o => o.userData.nativeObject===objects[0]);
    assert.ok(surface);
    const actual=surface.geometry.getAttribute('position');
    for (let i=0;i<3;i++) {
      assert.equal(after[i*3],actual.getX(i)); assert.equal(after[i*3+1],actual.getY(i)); assert.equal(after[i*3+2],actual.getZ(i));
      assert.equal(after[i*3+1],Math.fround(.004));
    }
    assert.deepEqual(after.slice(9),before.slice(9),'unbiased object and non-floor ink are untouched');
    for (const attr of Object.keys(base.attributes)) if (attr!=='position'&&attr!=='nativeWall')
      assert.deepEqual(candidate.getAttribute(attr).array,base.getAttribute(attr).array,attr+' must keep collision-space data');
    assert.deepEqual([...data.triangles],[...positions,...positions,...positions]);
    const cache=level._nativeInkRasterPositions;
    assert.deepEqual([...cache.keys()],[0],'only the resolved same-owner floor is retained');
    const camera=new T.OrthographicCamera(-3,3,3,-3,.1,12);
    camera.position.set(0,6,0);camera.up.set(0,0,-1);camera.lookAt(0,0,0);camera.updateMatrixWorld();
    for(const size of [4096,2048]){
      const coverage=mesh.capturePaintCoverage(paint);
      assert.equal(f.updatePaintQuality(game,size,{level,paint},T),true);
      mesh.bindPaint(paint,{coverage});
      assert.deepEqual(mesh.geometry.getAttribute('position').array,after,'resize reuses exact raster XYZ poses');
      const {x,y,pad,ppm}=faces[0].atlas;
      assert.deepEqual([...mesh.geometry.getAttribute('paintUv').array.slice(0,6)],
        [(x+pad)/size,(y+pad)/size,(x+pad)/size,(y+pad+4*ppm)/size,(x+pad+4*ppm)/size,(y+pad)/size].map(Math.fround));
      mesh.selectVisible(camera);
      assert.deepEqual([...mesh.geometry.index.array.slice(0,mesh.geometry.drawRange.count)],[0,1,2],'only marked original chart draws');
      assert.strictEqual(level._nativeInkRasterPositions,cache,'repack never rebuilds the lookup');
      assert.deepEqual([...paint.grid],[1,0,0]);assert.deepEqual(paint.counts,[1,0]);
    }
    level.releaseInkRasterPositions();
    assert.equal(level._nativeInkRasterPositions,null);
    assert.equal(cache.size,0,'retiring the level releases retained poses');
  } finally { base.dispose(); mesh.dispose(); material.dispose(); ordinary.dispose(); display.dispose(); }
});

test('back-to-back floor copies retain exact paint chart positions without painting cutouts or ambiguous duplicates', async()=>{
  const f=await fixture({fullRuntime:true,extraExports:`
    export {nativeDisplay,nativeInkGeometry} from './patches/native-stages/runtime/native-render.mjs';
    export {NativeLevel} from './patches/native-stages/runtime/native-level.mjs';`});
  const T=f.THREE, vb=[],ib=[],collisions=[],objects=[],objectIds=[];
  const names=[
    'Fld_Yunohana_MetalBolt_0147_1__SteelPlates',
    'Fld_Yunohana_AmmoCrate_grp05_1__AmmoCrate00',
    'Fld_Yunohana_AmmoCrate_grp09__AmmoCrate01',
    'ordinary-no-override',
  ];
  for(const [i,name] of names.entries()){
    const x=i*4,pts=[x,0,0,x,0,2,x+2,0,0];
    const ix=i===1?[0,1,2,0,2,1,1,2,0]:[0,1,2,0,2,1];
    objects.push({name,active:true,collidable:true,paintable:true,material:i===2?'cutout':'metal',
      bounds:[[x,0,0],[x+2,0,2]],vc:3,vo:vb.length/8,ic:ix.length,io:ib.length});
    for(let j=0;j<3;j++)vb.push(...pts.slice(j*3,j*3+3),0,1,0,j%2,j%2);
    ib.push(...ix);collisions.push(...pts);objectIds.push(i);
  }
  // An identical source XYZ owned by the correct render object is still not
  // a floor receiver if the authoritative chart marked it as non-Turf.
  collisions.push(...collisions.slice(0,9));objectIds.push(0);
  const data={manifest:{id:'scorch',bounds:{minX:-2,maxX:16,minZ:-2,maxZ:4},
    materials:{metal:{tint:'#8a8e90'},cutout:{maps:{opacity:'test-opa.png'}}},objects},
    vertices:new Float32Array(vb),indices:new Uint32Array(ib),triangles:new Float32Array(collisions),
    objectIds:new Int32Array(objectIds)};
  const faces=objectIds.map((o,id)=>({id,turf:id!==4,wall:id===4,triangles:[id],
    atlas:{x:0,y:id*32,pad:2,ppm:8},su:2,sv:2,origin:new T.Vector3(o*4,0,0),
    n:new T.Vector3(0,1,0),u:new T.Vector3(1,0,0),v:new T.Vector3(0,0,1)}));
  const level=Object.assign(Object.create(f.NativeLevel.prototype),{native:true,faces,data});
  const paint={level,paintFaces:faces,size:2048,ppm:8};level.nativePaint=paint;
  const visual=f.nativeDisplay(data,new Map(),'low',{prebuilt:true,captureInkDisplayPositions:true});
  const offsets=visual.takeInkDisplayPositions();
  const before=f.nativeInkGeometry(level,paint);
  const after=f.nativeInkGeometry(level,paint,{inkDisplayPositions:offsets,retainInkRasterPositions:true});
  const rebuilt=level.buildGeometry();
  try{
    const top=visual.group.children.find(m=>m.name===names[0]);
    const actual=top.geometry.getAttribute('position'),idx=top.geometry.index;
    assert.deepEqual([...idx.array.slice(0,6)],[3,4,5,0,2,1]);
    const positions=[...after.getAttribute('position').array];
    assert.deepEqual(positions.slice(0,9),[3,4,5].flatMap(i=>[actual.getX(i),actual.getY(i),actual.getZ(i)]));
    assert.equal(positions[1],Math.fround(.004));
    assert.deepEqual(positions.slice(9),collisions.slice(9),'cyclic duplicates, cutouts, unlisted objects and non-Turf never acquire a raster pose');
    for(const attr of Object.keys(before.attributes))if(attr!=='position'&&attr!=='nativeWall')
      assert.deepEqual(after.getAttribute(attr).array,before.getAttribute(attr).array,attr+' retains the authoritative chart');
    assert.deepEqual([...rebuilt.getAttribute('position').array],positions,'geometry rebuild retains the resolved position only');
    assertPoseLogical(after,before,rebuilt);
    assert.deepEqual([...level._nativeInkRasterPositions.keys()],[0]);
    assert.deepEqual([...data.vertices],vb);assert.deepEqual([...data.indices],ib);
    assert.deepEqual([...data.triangles],collisions);
  }finally{
    before.dispose();after.dispose();rebuilt.dispose();visual.dispose();level.releaseInkRasterPositions();
  }
});

test('composed B2B and authored bias carry only verified static opaque raster poses into paint',async()=>{
  const f=await fixture({fullRuntime:true,extraExports:`
    export {nativeDisplay,nativeInkGeometry} from './patches/native-stages/runtime/native-render.mjs';
    export {NativeLevel} from './patches/native-stages/runtime/native-level.mjs';`});
  const T=f.THREE,vb=[],ib=[],triangles=[],objects=[],ids=[],baseY=13.5;
  const names=['Fld_Yagara_Vinyl5__Vinyl','Fld_Yagara_TarpLarge10__TarpLarge','Fld_Yagara_TentCoverB_green4_1__VinylCover'];
  const shapes=[
    {x:0,ix:[0,1,2,0,2,1,3,4,5,6,7,8],rows:[0,3,6]},  // B2B, bias only, and zero-normal fallback
    {x:14,ix:[0,1,2,0,2,1,1,2,0],rows:[0]},             // cyclic duplicate does not map
    {x:20,ix:[0,1,2,0,2,1],rows:[0]},                   // cutout material does not map
  ];
  for(const [k,{x,ix,rows}] of shapes.entries()){
    const blocks=k===0?3:1;
    const pts=Array.from({length:blocks},(_,j)=>[x+j*4,baseY,0,x+j*4,baseY,2,x+j*4+2,baseY,0]).flat();
    objects.push({name:names[k],active:true,collidable:true,paintable:true,material:'m'+k,
      bounds:[[x,baseY,0],[x+blocks*4,baseY,2]],vc:pts.length/3,vo:vb.length/8,ic:ix.length,io:ib.length});
    for(let j=0;j<pts.length/3;j++)vb.push(...pts.slice(j*3,j*3+3),...(j>=6?[0,0,0]:[.05,1,.03]),j/10,j/10);
    ib.push(...ix);for(const t of rows){triangles.push(...pts.slice(t*3,t*3+9));ids.push(k);}
  }
  const materials={m0:{tint:'#242635'},m1:{tint:'#8a8e90'},m2:{tint:'#8bbacc',maps:{opacity:'test-opa.png'}}};
  const data={manifest:{id:'hagglefish',bounds:{minX:-2,maxX:24,minZ:-2,maxZ:4},materials,objects,geometry:{bakedDedup:true}},
    vertices:new Float32Array(vb),indices:new Uint32Array(ib),triangles:new Float32Array(triangles),objectIds:new Uint32Array(ids)};
  const faces=ids.map((_,id)=>({id,turf:true,wall:false,triangles:[id],atlas:{x:0,y:id*32,pad:2,ppm:8},su:2,sv:2,
    origin:new T.Vector3(triangles[id*9],baseY,0),n:new T.Vector3(0,1,0),u:new T.Vector3(1,0,0),v:new T.Vector3(0,0,1)}));
  const level=Object.assign(Object.create(f.NativeLevel.prototype),{native:true,faces,data});
  const paint={level,paintFaces:faces,size:2048,ppm:8};level.nativePaint=paint;
  const display=f.nativeDisplay(data,new Map(),'high',{prebuilt:true,captureInkDisplayPositions:true});
  const geometry=f.nativeInkGeometry(level,paint,{inkDisplayPositions:display.takeInkDisplayPositions(),retainInkRasterPositions:true});
  const raw=f.nativeInkGeometry(level,paint),rebuilt=level.buildGeometry();
  try{
    assertPoseLogical(geometry,raw,rebuilt);
    assert.deepEqual([...level._nativeInkRasterPositions.keys()],[0,1]);
    const surface=display.group.children.find(o=>o.userData.nativeObject===objects[0]);
    const p=surface.geometry.getAttribute('position'),ib=surface.geometry.index.array;
    const actual=[...geometry.getAttribute('position').array];
    for(const [face,t] of [[0,0],[1,2]])for(let k=0;k<3;k++){
      const index=ib[t*3+k];
      assert.deepEqual(actual.slice(face*9+k*3,face*9+k*3+3),[p.getX(index),p.getY(index),p.getZ(index)]);
    }
    const normY=Math.fround(1),len=Math.hypot(Math.fround(.05),normY,Math.fround(.03));
    assert.equal(actual[1],Math.fround(Math.fround(baseY+.004)+.004/len));
    assert.equal(actual[10],Math.fround(baseY+.004/len));
    assert.notEqual(actual[0],0,'authored-normal X displacement is not an arbitrary vertical lift');
    assert.notEqual(actual[2],0,'authored-normal Z displacement is not an arbitrary vertical lift');
    assert.deepEqual(actual.slice(18),triangles.slice(18),'zero-normal fallback, ambiguous duplicate and cutout stay unchanged');
    for(const attr of Object.keys(raw.attributes))if(attr!=='position'&&attr!=='nativeWall')assert.deepEqual(geometry.getAttribute(attr).array,raw.getAttribute(attr).array,attr);
    assert.deepEqual(rebuilt.getAttribute('position').array,geometry.getAttribute('position').array);
    assert.deepEqual([...data.triangles],triangles);
  }finally{geometry.dispose();raw.dispose();rebuilt.dispose();display.dispose();level.releaseInkRasterPositions();}
});

test('logical paint deltas are exact, wide palettes preserve wall bits, and extreme cardinality has a dense exact variant',()=>{
 const f=Math.fround,px=f(12+.0021),py=f(.006+0.0017),pz=f(-81+.001);
 const q=nativeInkPoseKey(12,f(.006),-81,px,py,pz);
 assert.deepEqual([f(px-q[0]),f(py-q[1]),f(pz-q[2])],[12,f(.006),-81]);
 assert.equal(nativeInkPoseKey(1e-20,0,0,1,0,0)[3],1,'rare unrepresentable delta uses literal source XYZ');
 const entries=new Map(Array.from({length:128},(_,i)=>[[i,2,3,0].join(','),i+1]));
 class Texture{constructor(data,width,height){this.image={data,width,height}}}
 const pose=makeNativeInkPose({DataTexture:Texture,Vector2:class{}},entries);
 assert.equal(pose.wide,true);
 assert.deepEqual(Uint16Array.of(2*128+1).map(v=>v%2),Uint16Array.of(1));
 assert.equal(makeNativeInkPose(null,{size:32768}).dense,true);
});
