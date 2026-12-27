import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {fixedMain805Models} from './fixtures/fixed-main805-models.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { checkCompatibility } from '../adapter.mjs';
import { adaptWeaponLodMaterialPacking } from '../weapon-lod-material-packing-adapter.mjs';
import {fileURLToPath, pathToFileURL} from 'node:url';
const ROOT=fileURLToPath(new URL('../../../',import.meta.url));
const {fixture}=await import(process.env.WEAPON_LOD_FIXTURE || './source-fixture.mjs');
const candidate=path.resolve(process.env.WEAPON_LOD_CANDIDATE||path.join(ROOT,'inkwave-public/src/game/character-lod.js'));
const baseline=path.resolve(process.env.WEAPON_LOD_BASELINE||path.join(ROOT,'patches/splatoon3/tests/fixtures/character-lod-pre-boundary.mjs'));
let cached;const context=()=>cached??=fixture({fullRuntime:true,productionComposition:true,extraExports:`
 export {clusterDecimate,farGeometry} from '${candidate}';
 ${baseline?`export {clusterDecimate as beforeCluster,farGeometry as beforeFar} from '${baseline}';`:''}
 export {getWeaponDef} from './inkwave-public/src/game/character-weapons.js';
 export {getInkMaterial,getPlasticMaterial} from './inkwave-public/src/game/character-mats.js';
 export {registeredWeaponModels} from './patches/splatoon3/runtime/weapon-models/registry.mjs';
 export {installMainWeaponCatalogRuntime} from './patches/splatoon3/runtime/main-weapon-catalog.mjs';
`}).then(f=>{f.installMainWeaponCatalogRuntime(f.installedRuntime,f.profile);return f;});
function synthetic(THREE,indexed=true,weapon=true,gradient=false){
 const g=new THREE.BufferGeometry(),positions=[0,0,0,2,0,0,0,2,0,.04,.04,.04,0,0,2,2,0,2];
 g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 g.setAttribute('normal',new THREE.Float32BufferAttribute(Array(6).fill([0,1,0]).flat(),3));
 g.setAttribute('aTint',new THREE.Float32BufferAttribute([.1,.2,.3,.4,.5,.6],1));
 if(weapon){g.setAttribute('aMat',new THREE.Float32BufferAttribute([0,0,0,3,3,3],1));g.setAttribute('color',new THREE.Float32BufferAttribute([0,.3,0,1,gradient?.1:0,gradient?.2:.3,gradient?.3:0,gradient?.5:1,0,.3,0,1,1,1,1,1,1,1,1,1,1,1,1,1],4));}
 if(indexed)g.setIndex([0,1,2,3,4,5]);return g;
}
function indexed(g,names){const h=crypto.createHash('sha256');const ii=g.index.array;for(const name of names){const a=g.attributes[name];const arr=new Float32Array(ii.length*a.itemSize);for(let i=0;i<ii.length;i++)for(let k=0;k<a.itemSize;k++)arr[i*a.itemSize+k]=a.getComponent(ii[i],k);h.update(Buffer.from(arr.buffer));}return h.digest('hex');}
function bytes(g){return g.index.array.byteLength+Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0);}
function mixed(g,name){const a=g.attributes[name],ii=g.index.array;if(!a)return 0;let count=0;for(let i=0;i<ii.length;i+=3){const values=[0,1,2].map(j=>Array.from({length:a.itemSize},(_,k)=>a.getComponent(ii[i+j],k)).join(','));if(new Set(values).size>1)count++;}return count;}
test('surviving weapon corners retain authored material and RGBA, including gradients',async()=>{const f=await context();for(const isIndexed of[true,false])for(const gradient of[false,true]){const src=synthetic(f.THREE,isIndexed,true,gradient),out=f.clusterDecimate(src,1);assert.equal(out.index.count,6);for(let corner=0;corner<6;corner++)for(const name of['aMat','color'])for(let k=0;k<src.attributes[name].itemSize;k++)assert.equal(out.attributes[name].getComponent(out.index.getX(corner),k),src.attributes[name].getComponent(corner,k),`${name}/${corner}/${k}`);if(baseline)assert.ok(mixed(f.beforeCluster(src,1),'aMat')>0,'old path reproduces cross-material pollution');}});
test('far weapon material IDs use exact byte packing but fractional materials retain float storage',async()=>{
 const f=await context();
 const original=synthetic(f.THREE,true,true,true);
 const packed=f.clusterDecimate(original,1);
 assert.equal(packed.attributes.aMat.array.BYTES_PER_ELEMENT,1,'integer material labels save 75% of their vertex buffer');
 const before=indexed(original,['aMat','color']);
 assert.equal(indexed(packed,['aMat','color']),before,'all original material IDs and RGBA corners remain bit exact');
 assert.equal(indexed(original,['aMat','color']),before,'source must remain immutable');
 original.attributes.aMat.setX(2,0.5);
 const fallback=f.clusterDecimate(original,1);
 assert.equal(fallback.attributes.aMat.array.BYTES_PER_ELEMENT,4,'fractional material IDs must not be quantized');
 assert.equal(fallback.attributes.aMat.getX(fallback.index.getX(2)),0.5);
});
test('nonweapon clustering stays byte-identical and the existing cache stays stable',{skip:!baseline},async()=>{const f=await context();for(const indexed of[true,false]){const src=synthetic(f.THREE,indexed,false),a=f.beforeCluster(src,1),b=f.clusterDecimate(src,1);assert.deepEqual(Buffer.from(a.index.array.buffer),Buffer.from(b.index.array.buffer));for(const name of Object.keys(a.attributes))assert.deepEqual(Buffer.from(a.attributes[name].array.buffer),Buffer.from(b.attributes[name].array.buffer));}const src=synthetic(f.THREE);const far=f.farGeometry(src,1);assert.equal(far,f.farGeometry(src,1));});
test('current catalog: all 65 retain triangle positions, normals, tint, source geometry and cache identity',{skip:!baseline},async()=>{const f=await context(),ids=[...new Set([...f.registeredWeaponModels(),'slosher'])];assert.equal(ids.length,65);const rows=[];let oldBytes=0,newBytes=0,inkWithoutUnusedChannels=0;
 for(const id of ids){
  const d=f.getWeaponDef(id),row={id};
  for(const [part,target] of [['body',700],['ink',300]]){
   const src=d[part],names=Object.keys(src.attributes),original=indexed(src,names),a=f.beforeFar(src,target);
   const inkMesh=part==='ink'?new f.THREE.Mesh(src,f.getInkMaterial(new f.THREE.Color(0xf35b2c))):null;
   const t=performance.now(),b=f.farGeometry(src,target,inkMesh),coldBuildMs=performance.now()-t;
   const full=f.farGeometry(src,target); // diagnostic/default still retains authored paint metadata
   assert.equal(b,f.farGeometry(src,target,inkMesh));assert.equal(indexed(src,names),original,id+' source immutable');
   if(inkMesh&&b!==src){
    inkWithoutUnusedChannels++;
    assert.notEqual(b,full,id+' uniform ink cache cannot alias the generic published geometry');
    assert.deepEqual(Object.keys(b.attributes).sort(),Object.keys(full.attributes).filter(n=>!['color','aMat'].includes(n)).sort());
    assert.equal(b.index.array.constructor,full.index.array.constructor);
    assert.deepEqual(b.index.array,full.index.array,id+' exact index values/order/storage');
    for(const name of Object.keys(b.attributes))assert.deepEqual(b.attributes[name].array,full.attributes[name].array,id+' exact all '+name+' vertices, indexed or not');
    assert.deepEqual(b.groups,full.groups);assert.deepEqual(b.drawRange,full.drawRange);
    assert.deepEqual(b.boundingSphere.center.toArray(),full.boundingSphere.center.toArray());assert.equal(b.boundingSphere.radius,full.boundingSphere.radius);
   }else assert.equal(b,full,id+' plastic or raw passthrough keeps full geometry identity');
   assert.equal(a.index.count,b.index.count,id+'/'+part+' triangle count');
   assert.equal(indexed(a,['position']),indexed(b,['position']),id+'/'+part+' silhouette');
   const stable=names.filter(n=>!['position','color','aMat'].includes(n));
   assert.equal(indexed(a,stable),indexed(b,stable),id+'/'+part+' normal/tint/animation attributes');
   assert.ok(mixed(full,'aMat')<=mixed(src,'aMat'),id+'/'+part+' no new material interpolation');
   assert.ok(mixed(full,'color')<=mixed(src,'color'),id+'/'+part+' only authored colour gradients');
   oldBytes+=bytes(a);newBytes+=bytes(b);row[part]={triangles:b.index.count/3,beforeBytes:bytes(a),afterBytes:bytes(b),mixedMaterialBefore:mixed(a,'aMat'),mixedMaterialAfter:mixed(full,'aMat'),mixedColorSource:mixed(src,'color'),mixedColorAfter:mixed(full,'color'),coldBuildMs};
  }
  assert.ok((row.body.afterBytes+row.ink.afterBytes)/(row.body.beforeBytes+row.ink.beforeBytes)<2,id+' geometry allocation growth bounded');rows.push(row);
 }
 assert.ok(inkWithoutUnusedChannels>0,'the test used actual uniform ink LODs rather than measuring the generic cache twice');
 const ratio=newBytes/oldBytes,largestDelta=rows.map(row=>({id:row.id,deltaBytes:['body','ink'].reduce((sum,part)=>sum+row[part].afterBytes-row[part].beforeBytes,0)})).sort((a,b)=>b.deltaBytes-a.deltaBytes).slice(0,12);
 // Owner-approved 25% (was 20%): the #2365 rebuilds add authored material borders,
 // so the current catalog measures 24.3%. The fixed-model guard below stays at 20%.
 assert.ok(newBytes<oldBytes*1.25,'current all65 cached geometry growth below 25%: '+JSON.stringify({oldBytes,newBytes,ratio,largestDelta}));
 // Current model complexity has separate absolute eight-player budgets. The unchanged
 // 20% algorithm-cost guard below uses immutable main805 models, never this changing catalog.
 if(process.env.WEAPON_LOD_REPORT)fs.writeFileSync(process.env.WEAPON_LOD_REPORT,JSON.stringify({models:ids.length,oldBytes,newBytes,rows},null,2));console.log('WEAPON_LOD_CURRENT_CATALOG '+JSON.stringify({models:ids.length,oldBytes,newBytes}));
});

test('uniform far ink keeps independent body, raw passthrough, recolour, custom-depth and disposal semantics',async()=>{
 const f=await context(),T=f.THREE,src=synthetic(T,true,true,true),orange=new T.Color(0xf35b2c),blue=new T.Color(0x3f51cd);
 const ink=new T.Mesh(src,f.getInkMaterial(orange)),unclipped=f.farGeometry(src,1),slim=f.farGeometry(src,1,ink);
 assert.ok(slim!==unclipped&&slim!==src);assert.deepEqual(Object.keys(slim.attributes).sort(),['aTint','normal','position']);
 assert.deepEqual(slim.index.array,unclipped.index.array);
 assert.deepEqual(slim.attributes.position.array,unclipped.attributes.position.array);
 assert.deepEqual(slim.attributes.normal.array,unclipped.attributes.normal.array);
 assert.ok(unclipped.attributes.color&&unclipped.attributes.aMat&&src.attributes.color&&src.attributes.aMat);
 assert.equal(f.farGeometry(src,1,new T.Mesh(src,f.getInkMaterial(blue))),slim);
 const body=new T.Mesh(src,f.getPlasticMaterial());assert.equal(f.farGeometry(src,1,body),unclipped);
 const modified=f.getInkMaterial(orange).clone();
 for(const configure of [m=>{m.vertexColors=true;},m=>{m.onBeforeCompile=()=>{};},m=>{m.alphaTest=0.1;},m=>{m.customProgramCacheKey=()=> 'future';}]){
   const m=modified.clone();configure(m);assert.equal(f.farGeometry(src,1,new T.Mesh(src,m)),unclipped);
 }
 ink.customDepthMaterial=new T.MeshDepthMaterial();assert.equal(f.farGeometry(src,1,ink),unclipped);ink.customDepthMaterial=null;
 ink.customDistanceMaterial=new T.MeshDistanceMaterial();assert.equal(f.farGeometry(src,1,ink),unclipped);ink.customDistanceMaterial=null;
 const small=synthetic(T,true,true);assert.equal(f.farGeometry(small,2,new T.Mesh(small,f.getInkMaterial(orange))),small);
 let genericDisposed=0,inkDisposed=0;unclipped.addEventListener('dispose',()=>genericDisposed++);slim.addEventListener('dispose',()=>inkDisposed++);
 src.dispose();assert.equal(genericDisposed,1);assert.equal(inkDisposed,1);assert.notEqual(f.farGeometry(src,1,ink),slim);
});

test('Bloblobber kits trim only unreferenced far vertices without changing drawn corners or culling',async()=>{
 const f=await context();
 for(const id of ['s3-slosher-bathtub','s3-slosher-bathtub-01']){
  const d=f.getWeaponDef(id);
  for(const [part,target] of [['body',700],['ink',300]]){
   const src=d[part], names=Object.keys(src.attributes), original=indexed(src,names);
   const far=f.farGeometry(src,target), full=f.clusterDecimate(src,far.userData.cell);
   assert.equal(far,f.farGeometry(src,target),id+' '+part+' cache entry');
   assert.equal(indexed(src,names),original,id+' '+part+' unchanged near mesh');
   assert.equal(indexed(far,names),indexed(full,names),id+' '+part+' exact drawn corner order, materials, normals and positions');
   assert.equal(far.index.count,full.index.count);
   assert.equal(far.attributes.position.count,new Set(far.index.array).size);
   assert.ok(bytes(far)<bytes(full),id+' '+part+' unused bytes removed');
   assert.deepEqual(far.boundingSphere.center.toArray(),full.boundingSphere.center.toArray());
   assert.equal(far.boundingSphere.radius,full.boundingSphere.radius);
  }
 }
 for(const part of ['body','ink'])assert.notEqual(f.getWeaponDef('s3-slosher-washtub')[part].userData.iwCompactFarVertices,true);
});

// A model rebuild must not silently change the denominator of an algorithm regression guard.
// Conversely, this guard is not permission for any increase in current eight-player workload.
test('fixed main805 catalog: boundary-preservation algorithm cached growth stays below 20%',async()=>{
 const f=await context(),fixed=await fixedMain805Models();let oldBytes=0,newBytes=0;const rows=[];
 for(const {id,definition} of fixed.models){const row={id};for(const[part,target]of[['body',700],['ink',300]]){
  const source=definition[part],a=f.beforeFar(source,target),b=f.farGeometry(source,target);
  assert.equal(a.index.count,b.index.count,id+'/'+part+' fixed triangle count');
  assert.equal(indexed(a,['position']),indexed(b,['position']),id+'/'+part+' fixed spatial algorithm');
  oldBytes+=bytes(a);newBytes+=bytes(b);row[part]={beforeBytes:bytes(a),afterBytes:bytes(b)};
 }rows.push(row);}
 assert.ok(newBytes<oldBytes*1.20,'fixed-main805 all65 algorithm cached growth below 20%; not a current-catalog or simultaneous-visible budget');
 const report={scope:'Algorithm-only cost, immutable main805 repository-source model inputs. Current all65 correctness is a separate mandatory test; current eight-player memory/triangle/draw budgets are browser gates.',commit:fixed.commit,archiveSha256:fixed.archiveSha256,fixtureInitializationMs:fixed.initializationMs,models:fixed.models.length,oldBytes,newBytes,rows};
 if(process.env.WEAPON_LOD_FIXED_REPORT)fs.writeFileSync(process.env.WEAPON_LOD_FIXED_REPORT,JSON.stringify(report,null,2));
 console.log('WEAPON_LOD_FIXED_ALGORITHM '+JSON.stringify({...report,rows:undefined}));
});

test('the locked upstream remains compatible and both composed lifetime calls admit only their live ink mesh',()=>{
 const source=path.join(ROOT,'inkwave-public');
 checkCompatibility(source);
 const rel='src/game/character.js', raw=fs.readFileSync(path.join(source,rel),'utf8');
 const composed=adaptBuildSource(rel,raw);
 assert.match(composed,/farGeometry\(w\.def\.ink, 300, w\.inkFar\);/);
 assert.match(composed,/x\.inkFar\.geometry = farT \? farGeometry\(x\.def\.ink, 300, x\.inkFar\) : x\.def\.ink;/);
 const lod='src/game/character-lod.js', rawLod=fs.readFileSync(path.join(source,lod),'utf8');
 assert.equal(adaptBuildSource(lod,rawLod),adaptWeaponLodMaterialPacking(lod,rawLod),'far ink cache is owned by the direct LOD source');
 assert.throws(()=>adaptBuildSource(rel,raw.replace('farGeometry(w.def.ink, 300);','farGeometry(w.def.ink, 100);')),/warm native uniform ink far geometry/);
});
