import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {fixture} from './source-fixture.mjs';
if(process.env.INKWAVE_BUILT_SITE){const site=path.resolve(process.env.INKWAVE_BUILT_SITE),m=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json'))),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),sourceHash=sha(fs.readFileSync(new URL('../runtime/weapon-models/variants-c-next-followup.mjs',import.meta.url))),registryHash=sha(fs.readFileSync(path.join(site,'patches/splatoon3/runtime/weapon-models/registry.mjs')));assert.equal(m.files['patch/runtime/weapon-models/variants-c-next-followup.mjs'],sourceHash);assert.equal(m.artifacts['patches/splatoon3/runtime/weapon-models/registry.mjs'],registryHash);console.log('C_NEXT_EMITTED_BINDING',JSON.stringify({inputHash:m.inputHash,contentHash:m.contentHash,sourceHash,registryHash}));}
const f=await fixture({fullRuntime:true,productionComposition:true,includeCharacter:true,realProjectiles:true,vmMathRandom:()=>.5,extraExports:`export {weaponModelSpec,registeredWeaponVariantModels,buildWeaponModel} from './patches/splatoon3/runtime/weapon-models/registry.mjs';export {ALTERNATE_WEAPON_KITS} from './patches/splatoon3/runtime/alternate-weapon-kits-data.mjs';export {animateWeapon} from './inkwave-public/src/game/character-weapons.js';export {installMainWeaponCatalogRuntime} from './patches/splatoon3/runtime/main-weapon-catalog.mjs';`});
const THREE=f.THREE,rows=['Slosher_Strong_01','Roller_Hunter_01'],V=Object.fromEntries(rows.map(row=>{const s=f.weaponModelSpec(row);assert.ok(s);assert.equal(s.sourceRow,row);assert.ok(f.registeredWeaponVariantModels().includes(row));return[row,s]}));
const palettes={Roller_Hunter_01:{'#86202b':'#264caf','#4e0f17':'#172b66','#822331':'#9c6d31'}};
const fresh=()=>({kind:'native',parts:{}}), channels=d=>Object.fromEntries([...Object.entries(d).filter(([,v])=>v?.isBufferGeometry),...Object.entries(d.parts).map(([k,p])=>['parts.'+k,p.src])]);
const raw=g=>({attrs:Object.fromEntries(Object.entries(g.attributes).map(([k,a])=>[k,{type:a.array.constructor.name,itemSize:a.itemSize,normalized:a.normalized,array:Array.from(a.array)}])),index:Array.from(g.index?.array||[]),groups:g.groups});
for(const [row,spec]of Object.entries(V).filter(([row])=>row!=='Slosher_Strong_01'))test(row+' retains all native geometry, ownership, sockets and builder hooks; exact authored palette',()=>{
 const base=f.weaponModelSpec(spec.baseId),a=base.build(fresh()),b=spec.build(fresh()),c=base.build(fresh());
 for(const [k,v]of Object.entries(base))if(k!=='build'&&k!=='id')assert.equal(spec[k],v,k);
 const ga=channels(a),gb=channels(b),gc=channels(c);assert.deepEqual(Object.keys(gb),Object.keys(ga));
 const allowed=new Set([b.body,b.drumCaps,...Object.values(b.parts).filter(p=>p.mat==='body'&&!p.hidden).map(p=>p.src)]);
 const pairs=Object.entries(palettes[row]).map(([x,y])=>[new THREE.Color(x),new THREE.Color(y)]),hits=pairs.map(()=>0);let bytes=0,triangles=0,extraBytes=0,extraTriangles=0;
 for(const [key,g]of Object.entries(ga)){
  assert.deepEqual(raw(gc[key]),raw(g),'subsequent base build unaffected');const actual=raw(gb[key]),expected=raw(g);
  if(allowed.has(gb[key]))for(let i=0;i<g.attributes.color.count;i++){
   const arr=g.attributes.color.array,j=pairs.findIndex(([x])=>Math.abs(arr[i*3]-x.r)<1e-6&&Math.abs(arr[i*3+1]-x.g)<1e-6&&Math.abs(arr[i*3+2]-x.b)<1e-6);
   if(j>=0){hits[j]++;const color=pairs[j][1].toArray();for(let k=0;k<3;k++)expected.attrs.color.array[i*3+k]=Math.fround(color[k]);}
  }
  if(row==='Roller_Hunter_01'&&key==='parts.hinge'){
   const count=g.attributes.position.count, g2=gb[key];
   assert.equal(g2.attributes.position.count-count,6,'only the printed warning outline adds points');
   const gold=Array.from(new THREE.Color('#d6ad62').toArray(),Math.fround), marked=[];
   for(let i=0;i<count+6;i++)if(gold.every((v,k)=>actual.attrs.color.array[i*3+k]===v))marked.push(i);
   assert.equal(marked.length,6,'the warning is the only new brass group');
   const first=marked[0], isMark=i=>i>=first&&i<first+6;
   assert.deepEqual(marked,Array.from({length:6},(_,i)=>first+i));
   const offset=actual.index.findIndex(isMark);
   assert.ok(offset>=0&&offset%3===0);
   const suffix=actual.index.splice(offset,18);
   assert.deepEqual(suffix,[0,1,3,1,4,3,1,2,4,2,5,4,2,0,5,0,3,5].map(i=>i+first));
   assert.ok(!actual.index.some(isMark),'marker vertices used only by their six surfaces');
   actual.index=actual.index.map(i=>i>=first+6?i-6:i);
   for(const i of marked){
    const q=g2.attributes.position;
    assert.ok(Math.abs(q.getY(i)-.1205)<1e-6&&Math.abs(q.getX(i))<.08&&q.getZ(i)>.29&&q.getZ(i)<.46,'print stays on top of rectangular case');
    assert.deepEqual(actual.attrs.color.array.slice(i*3,i*3+3),gold,'only Foil marked in brass');
    assert.equal(g2.attributes.normal.getY(i),1,'print faces away from the metal');
   }
   for(const [name,a]of Object.entries(actual.attrs)){
    assert.equal(a.array.length-expected.attrs[name].array.length,a.itemSize*6);
    extraBytes+=(a.array.length-expected.attrs[name].array.length)*g2.attributes[name].array.BYTES_PER_ELEMENT;
    a.array.splice(first*a.itemSize,6*a.itemSize);
   }
   extraBytes+=suffix.length*g2.index.array.BYTES_PER_ELEMENT;extraTriangles+=suffix.length/3;
  }
  for(let i=0;i<actual.attrs.color.array.length;i++)assert.equal(actual.attrs.color.array[i],expected.attrs.color.array[i],key+' color component '+i);assert.deepEqual(actual,expected,key);bytes+=Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0)+(g.index?.array.byteLength||0);triangles+=(g.index?.count||g.attributes.position.count)/3;
 }
 assert.ok(hits.every(n=>n>0));
 for(const key of Object.keys(a).filter(k=>!ga[k]&&k!=='parts'))assert.deepEqual(b[key],a[key],key);
 assert.deepEqual(Object.keys(b.parts),Object.keys(a.parts));for(const k of Object.keys(a.parts))for(const prop of Object.keys(a.parts[k]).filter(x=>x!=='src'))assert.deepEqual(b.parts[k][prop],a.parts[k][prop],k+'.'+prop);
 const candidateBytes=Object.values(gb).reduce((n,g)=>n+Object.values(g.attributes).reduce((m,a)=>m+a.array.byteLength,0)+(g.index?.array.byteLength||0),0),candidateTriangles=Object.values(gb).reduce((n,g)=>n+(g.index?.count||g.attributes.position.count)/3,0);assert.equal(candidateBytes,bytes+extraBytes);assert.equal(candidateTriangles,triangles+extraTriangles);assert.equal(extraTriangles,6);console.log(JSON.stringify({row,hits,triangles,geometryBytes:bytes,addedTriangles:candidateTriangles-triangles,addedBytes:candidateBytes-bytes,allAttributeBytesEqualExceptExactPalette:true}));
 for(const d of [a,b,c])for(const g of new Set(Object.values(channels(d))))g.dispose();
});

test('Slosher_Strong_01 adds the referenced body detail, retaining the native sockets and ink channels',()=>{
 const spec=V.Slosher_Strong_01,base=f.weaponModelSpec(spec.baseId);
 assert.equal(spec.visualStatus,'reference-shaped-procedural');
 assert.match(spec.stockReference,/^https:\/\/splatoonwiki\.org\/wiki\/File:S3_Weapon_Main_/);
 for(const [k,v] of Object.entries(base))if(k!=='build'&&k!=='id')assert.equal(spec[k],v,k);
 const a=base.build(fresh()),b=spec.build(fresh()),c=base.build(fresh());
 const ga=channels(a),gb=channels(b),gc=channels(c);
 assert.deepEqual(Object.keys(gb),Object.keys(ga));
 assert.notDeepEqual(raw(gb.body).attrs.position,raw(ga.body).attrs.position,'physical model detail, not palette only');
 for(const [key,g] of Object.entries(ga)){
  assert.deepEqual(raw(gc[key]),raw(g),'subsequent base build unaffected');
  if(key!=='body')assert.deepEqual(raw(gb[key]),raw(g),key);
  assert.ok(Object.values(gb[key].attributes).every(at=>at.array.every(Number.isFinite)),key+' finite geometry');
 }
 for(const key of Object.keys(a).filter(k=>!ga[k]&&k!=='parts'))assert.deepEqual(b[key],a[key],key);
 for(const k of Object.keys(a.parts))for(const prop of Object.keys(a.parts[k]).filter(x=>x!=='src'))assert.deepEqual(b.parts[k][prop],a.parts[k][prop],k+'.'+prop);
 for(const d of [a,b,c])for(const g of new Set(Object.values(channels(d))))g.dispose();
});

for(const [row,spec]of Object.entries(V))test(row+' official kit and row select the same distinct registered finish',()=>{
 const kit=f.ALTERNATE_WEAPON_KITS.find(k=>k.main===row);assert.ok(kit);assert.equal(f.weaponModelSpec(kit.id),spec);assert.notEqual(spec,f.weaponModelSpec(spec.baseId));
 const a=f.buildWeaponModel(kit.id,fresh()),b=f.buildWeaponModel(row,fresh());assert.equal(a.modelId,spec.baseId);assert.equal(a.modelVariantId,row);for(const [k,g]of Object.entries(channels(a)))assert.deepEqual(raw(g),raw(channels(b)[k]));
 for(const d of [a,b])for(const g of new Set(Object.values(channels(d))))g.dispose();
});
test('Flingza hardware and tread retain the original cylinder contact envelope', () => {
 for (const id of ['s3-roller-hunter', 'Roller_Hunter_01']) {
  const d=f.weaponModelSpec(id).build(fresh());
  try {
   const halfWidth=1.393/2+.022, outerRadius=.14*1.05;
   let minX=Infinity, maxX=-Infinity, radius=0;
   for (const g of [d.drum,d.drumCaps]) {
    const p=g.attributes.position;
    for (let i=0;i<p.count;i++) {
     minX=Math.min(minX,p.getX(i)); maxX=Math.max(maxX,p.getX(i));
     radius=Math.max(radius,Math.hypot(p.getY(i),p.getZ(i)));
    }
   }
   assert.ok(Math.abs(minX+halfWidth)<1e-7,id+' original left contact extremum');
   assert.ok(Math.abs(maxX-halfWidth)<1e-7,id+' original right contact extremum');
   assert.ok(Math.abs(radius-outerRadius)<1e-7,id+' original radial contact extremum');
  } finally { for (const g of new Set(Object.values(channels(d)))) g.dispose(); }
 }
});
test('actual native Actor weapon channels retain materials and near/far firing/rolling motion for both variants',()=>{
 f.installMainWeaponCatalogRuntime(f.installedRuntime,f.profile);f.G.scene=new THREE.Scene();
 const actor=(id,team)=>{const a=new f.Actor({team,weapon:id,CharacterClass:f.Character,style:{hair:0,skin:2,outfit:0,eyes:0}});a.character.actor=a;a.character.onEvent=null;return a;};
 const transform=p=>{const q={position:p.position.toArray(),quaternion:p.quaternion.toArray(),scale:p.scale.toArray(),visible:p.visible};for(const name of ['position','quaternion','scale'])assert.ok(q[name].every(Number.isFinite),name+' finite');return q;};
 const pose=w=>({parts:Object.fromEntries(Object.entries(w.parts).map(([k,p])=>[k,transform(p)])),meshes:Object.fromEntries(['body','ink','bodyFar','inkFar','drum','fold'].filter(k=>w[k]).map(k=>[k,transform(w[k])])),state:Array.from(w.ps||[])});
 const material=m=>m?{type:m.type,transparent:m.transparent,opacity:m.opacity,side:m.side,depthWrite:m.depthWrite,roughness:m.roughness,metalness:m.metalness,color:m.color?.toArray(),emissive:m.emissive?.toArray(),emissiveIntensity:m.emissiveIntensity}:null;
 let frames=0;
 for(const team of [0,1])for(const [row,spec]of Object.entries(V)){const kit=f.ALTERNATE_WEAPON_KITS.find(k=>k.main===row),a=actor(spec.baseId,team),b=actor(kit.id,team);try{
  assert.equal(b.character.weapon.def.modelId,spec.baseId);assert.equal(b.character.weapon.def.modelVariantId,row);for(const w of [a.character.weapon,b.character.weapon]){assert.ok(w.body&&w.ink&&w.bodyFar&&w.inkFar);if(row==='Slosher_Strong_01')assert.ok(w.parts.surface);else assert.ok(w.fold&&w.drum&&w.parts.hinge&&w.parts.hingeInk);}
  for(const near of [true,false])for(const firing of [false,true])for(const rolling of [0,1])for(let i=0;i<30;i++){
   const st={t:i/60,dt:1/60,near,hand:0,color:f.G.teamColors[team],charge:.5,full:false,chargeFlash:.2,firing,rolling,grounded:true,groundSpeed:2,sinceShoot:.06,sinceFlick:.2,sinceRelease:.03,worldQuat:new THREE.Quaternion()};
   for(const actor of [a,b]){actor.character.s3RollerFlick={vertical:!rolling,elapsed:i/60,interval:1};f.animateWeapon(actor.character.weapon,{...st,runner:{a:actor}});}if(row==='Roller_Hunter_01'){assert.equal(b.character.weapon.flingExt,a.character.weapon.flingExt);assert.ok(Number.isFinite(b.character.weapon.flingExt));if(near&&!rolling&&i===29)assert.ok(b.character.weapon.flingExt>.9,'real extension must occur');}assert.deepEqual(pose(b.character.weapon),pose(a.character.weapon));assert.ok(Array.from(b.character.weapon.ps).every(Number.isFinite));frames++;
  }
  for(const k of ['body','ink','bodyFar','inkFar','drum'])assert.deepEqual(material(b.character.weapon[k]?.material),material(a.character.weapon[k]?.material),k+' material');
  for(const k of Object.keys(a.character.weapon.parts)){const x=a.character.weapon.parts[k].userData.mesh,y=b.character.weapon.parts[k].userData.mesh;assert.equal(y.material.type,x.material.type);for(const name of ['transparent','opacity','side','depthWrite','roughness','metalness'])assert.equal(y.material[name],x.material[name],name);assert.deepEqual(y.material.color?.toArray(),x.material.color?.toArray());assert.equal(b.character.weapon.def.parts[k].mat,a.character.weapon.def.parts[k].mat);assert.equal(y.visible,x.visible);}
 }finally{a.character.dispose();b.character.dispose();}}
 assert.equal(frames,960);console.log('C_NEXT_NATIVE_MOTION',JSON.stringify({frames}));
});
