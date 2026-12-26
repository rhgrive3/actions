import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixture } from './source-fixture.mjs';
let loaded;
const production=()=>loaded??=fixture({extraExports:`
export { VARIANT_MODELS } from './patches/splatoon3/runtime/weapon-models/variants-ranged-defense.mjs';
export { makeLampMaterial } from './inkwave-public/src/game/character-weapons.js';
export * as CH from './patches/splatoon3/runtime/weapon-models/chargers.mjs';
export * as SP from './patches/splatoon3/runtime/weapon-models/splatlings.mjs';
export * as DU from './patches/splatoon3/runtime/weapon-models/dualies.mjs';
export * as BR from './patches/splatoon3/runtime/weapon-models/brellas.mjs';
export * as ST from './patches/splatoon3/runtime/weapon-models/stringers.mjs';`});
const geometries=d=>[['body',d.body],['ink',d.ink],...Object.entries(d.parts).map(([n,p])=>[n,p.src]),['glow',d.glow]].filter(([,g])=>g?.attributes);
function signature(d){return geometries(d).map(([n,g])=>[n,...Object.entries(g.attributes).map(([k,a])=>[k,Array.from(a.array)]),Array.from(g.index?.array??[])]);}
// The reviewed Mk II indicator changes finish, not ownership: the actual
// native lamp keeps its own material channel, while ink is compared separately.
function assertFocusIndicator(f,base,actual){
 assert.equal(base.mat,'lamp','Mk I indicator uses the dedicated lamp channel');
 assert.equal(actual.mat,'lamp','Mk II indicator uses the dedicated lamp channel');
 assert.deepEqual({...base.lamp},{color:'#0a2a20',emissive:'#27e0a0',intensity:1.3},'Mk I keeps its green lamp');
 assert.deepEqual({...actual.lamp},{...base.lamp,color:'#211330',emissive:'#bd68ff'},'Mk II violet lamp metadata');
 const rgb=hex=>{const {r,g,b}=new f.THREE.Color(hex);return new Float32Array([r,g,b]);};
 for(const [name,part,hex] of [['Mk I',base,'#27e0a0'],['Mk II',actual,'#9e59e3']]){
  const c=part.src.attributes.color,want=rgb(hex);
  assert.ok(c.count>0&&part.src.index.count>0,name+' indicator has indexed geometry');
  for(let i=0;i<c.count;i++)assert.ok(c.getX(i)===want[0]&&c.getY(i)===want[1]&&c.getZ(i)===want[2],name+' fixed indicator vertex color');
 }
 const material=f.makeLampMaterial(actual.lamp);
 try{
  assert.equal(material.name,'iw-lamp');
  assert.equal(material.color.getHexString(),'211330');
  assert.equal(material.emissive.getHexString(),'bd68ff');
  assert.equal(material.emissiveIntensity,base.lamp.intensity);
 }finally{material.dispose();}
}
test('ranged variants own fresh finishes while preserving exact topology, channels, ink and gameplay anchors',async()=>{
 const f=await production(),base={...f.CH.MODELS,...f.SP.MODELS,...f.DU.MODELS,...f.BR.MODELS,...f.ST.MODELS};
 const fresh=()=>({kind:'test-family',parts:{},gripL:{pos:new f.THREE.Vector3(0,0,.1),handZ:new f.THREE.Vector3(0,0,1),handY:new f.THREE.Vector3(0,1,0)}});
 const rows=JSON.parse(fs.readFileSync(new URL('../reference/weapon-variants-ranged-defense-1130.json',import.meta.url))).records;
 for(const [id,spec] of Object.entries(f.VARIANT_MODELS)){
  if(spec.inkPartition||spec.addedDetail)continue;
  assert.ok(rows.some(r=>r.sourceRow===id&&r.baseId===spec.baseId),id+' pinned row');
  const original=base[spec.baseId].build(fresh()),snapshot=signature(original),v=spec.build(fresh());
  assert.deepEqual(signature(original),snapshot,id+' base untouched');
  assert.equal(spec.animate,base[spec.baseId].animate,id+' identical animation');
  assert.equal(spec.hold,base[spec.baseId].hold,id+' identical hold');
  assert.equal(v.kind,original.kind);assert.deepEqual(v.muzzle.toArray(),original.muzzle.toArray());
  assert.deepEqual(Object.keys(v.parts),Object.keys(original.parts));
  const focusIndicator=id==='Shelter_Focus_01';
  if(focusIndicator)assertFocusIndicator(f,original.parts.led,v.parts.led);
  let changed=0;
  for(const [n,g] of geometries(v)){
   const b=new Map(geometries(original)).get(n);assert.ok(b,id+' '+n);
   const fixedString=id==='Stringer_Short_01'&&['string','stringL'].includes(n);
   assert.deepEqual(Array.from(g.index?.array??[]),Array.from(b.index?.array??[]),id+' index '+n);
   for(const [a,attr] of Object.entries(g.attributes)){
    assert.ok(Array.from(attr.array).every(Number.isFinite),id+' finite '+n+'.'+a);
    if(fixedString&&a==='color'){
     const black=new f.THREE.Color('#24272a');
     for(let i=0;i<attr.count;i++)assert.deepEqual([attr.getX(i),attr.getY(i),attr.getZ(i)],Array.from(new Float32Array([black.r,black.g,black.b])),id+' sourced fixed string');
     assert.notDeepEqual(Array.from(attr.array),Array.from(b.attributes.color.array));changed++;
    } else if(focusIndicator&&n==='led'&&a==='color') {
     assert.notDeepEqual(Array.from(attr.array),Array.from(b.attributes.color.array),id+' only this lamp color is variant-owned');changed++;
    } else if(a!=='color'||n==='ink'||n==='glow'||original.parts[n]?.mat!=='body'&&n!=='body') assert.deepEqual(Array.from(attr.array),Array.from(b.attributes[a].array),id+' unchanged '+n+'.'+a);
    else if(!Buffer.from(attr.array.buffer).equals(Buffer.from(b.attributes[a].array.buffer)))changed++;
   }
   if(v.parts[n]) {assert.deepEqual(v.parts[n].pivot.toArray(),original.parts[n].pivot.toArray());assert.equal(v.parts[n].mat,fixedString?'body':original.parts[n].mat);}
  }
  assert.ok(changed>0,id+' visible owned color difference');
  assert.deepEqual(signature(spec.build(fresh())),signature(v),id+' deterministic');
 }
});

test('Recycled Brella Mk II indicator rejects a Mk I finish, team-ink channel or wrong emission',async()=>{
 const f=await production(),spec=f.VARIANT_MODELS.Shelter_Focus_01;
 const fresh=()=>({kind:'shooter',parts:{}});
 const b=f.BR.MODELS[spec.baseId].build(fresh()).parts.led,v=spec.build(fresh()).parts.led;
 assertFocusIndicator(f,b,v);
 assert.throws(()=>assertFocusIndicator(f,b,{...v,src:b.src}),/Mk II fixed indicator vertex color/);
 assert.throws(()=>assertFocusIndicator(f,b,{...v,mat:'ink'}),/Mk II indicator uses the dedicated lamp channel/);
 assert.throws(()=>assertFocusIndicator(f,b,{...v,lamp:{...v.lamp,emissive:b.lamp.emissive}}),/Mk II violet lamp metadata/);
});

function triangles(g) {
 const p=g.attributes.position,n=g.attributes.normal,out=[];
 for(let i=0;i<g.index.count;i+=3)out.push([0,1,2].map(j=>{const k=g.index.getX(i+j);return [p.getX(k),p.getY(k),p.getZ(k),n.getX(k),n.getY(k),n.getZ(k)].join(',');}).join('|'));
 return out.sort();
}
test('Heavy Edit Nouveau transfers only ammo-box triangles to native team ink, conserving complete surface and all animation',async()=>{
 const f=await production(),spec=f.VARIANT_MODELS.Spinner_HyperShort_01,base=f.SP.MODELS[spec.baseId];
 const fresh=()=>({kind:'splatling',parts:{},gripL:{pos:new f.THREE.Vector3(0,0,.1),handZ:new f.THREE.Vector3(0,0,1),handY:new f.THREE.Vector3(0,1,0)}});
 const b=base.build(fresh()),v=spec.build(fresh()),before=signature(b);
 assert.deepEqual([...triangles(b.body),...triangles(b.ink)].sort(),[...triangles(v.body),...triangles(v.ink)].sort());
 assert.ok(v.body.index.count<b.body.index.count);assert.ok(v.ink.index.count>b.ink.index.count);
 assert.equal(v.body.index.count+v.ink.index.count,b.body.index.count+b.ink.index.count);
 assert.deepEqual(v.muzzle.toArray(),b.muzzle.toArray());assert.equal(spec.animate,base.animate);
 for(const [name,p] of Object.entries(b.parts))assert.deepEqual(triangles(v.parts[name].src),triangles(p.src));
 // Every old ink triangle survives. Newly owned ink is only the original grey box.
 const expected=[];const col=b.body.attributes.color,grey=new f.THREE.Color('#d9d8d3');
 for(let i=0;i<b.body.index.count;i+=3){const ids=[0,1,2].map(j=>b.body.index.getX(i+j));if(ids.every(k=>Math.abs(col.getX(k)-grey.r)<1e-6&&Math.abs(col.getY(k)-grey.g)<1e-6&&Math.abs(col.getZ(k)-grey.b)<1e-6))expected.push(i);}
 assert.equal(v.ink.index.count-b.ink.index.count,expected.length*3);
 assert.deepEqual(signature(b),before);assert.deepEqual(signature(spec.build(fresh())),signature(v));
});

test('production Twinklez has fixed silver tanks and team-ink nozzle tips in both hands',async()=>{
 const f=await fixture({fullRuntime:true,includeCharacter:true,productionComposition:true,extraExports:`
export {getWeaponDef} from './inkwave-public/src/game/character-weapons.js';`});
 const base=f.getWeaponDef('dualies'), right=f.getWeaponDef('Maneuver_Normal_02'), left=f.getWeaponDef('Maneuver_Normal_02',true);
 assert.notEqual(left,right);
 const silver=new f.THREE.Color('#bac2bc'), display=new f.THREE.Color('#a4dbbf');
 const hasColor=(attr,i,c)=>Math.abs(attr.getX(i)-c.r)<1e-5 && Math.abs(attr.getY(i)-c.g)<1e-5 && Math.abs(attr.getZ(i)-c.b)<1e-5;
 for(const [d,sign] of [[right,-1],[left,1]]){
  assert.equal(d.modelVariantId,'Maneuver_Normal_02');
  assert.equal(d.dual,true);
  assert.ok(d.muzzle.distanceTo(base.muzzle)<1e-8);
  const tip=d.ink.attributes.position;
  assert.ok(tip.count>0 && tip.count<base.ink.attributes.position.count);
  const index=d.ink.index.array;
  let paintedTriangles=0;
  for(let n=0;n<index.length;n+=3){
   const ids=[index[n],index[n+1],index[n+2]];
   // The native renderer appends an invisible zero-area part at the origin.
   if(ids.every(i=>tip.getX(i)===0 && tip.getY(i)===0 && tip.getZ(i)===0))continue;
   paintedTriangles++;
   assert.ok(ids.every(i=>tip.getY(i)>.035 && tip.getZ(i)>.20),'only the nozzle tip remains team ink');
  }
  assert.ok(paintedTriangles>0);
  const {position,color}=d.body.attributes;
  let tankVertices=0, displayVertices=0;
  for(let i=0;i<position.count;i++){
   if(position.getY(i)<-.05 && position.getZ(i)<-.04 && hasColor(color,i,silver))tankVertices++;
   if(hasColor(color,i,display)){
    displayVertices++;
    assert.ok(sign*position.getX(i)>.045,'display faces the outside of its hand');
   }
  }
  assert.ok(tankVertices>0,'silver tank uses a fixed body surface');
  assert.ok(displayVertices>0,'outward display is present');
 }
});

test('MIL-K fixed red strings keep bow animation and all geometry unchanged',async()=>{
 const f=await production(),spec=f.VARIANT_MODELS.Stringer_Short_02,base=f.ST.MODELS[spec.baseId];
 const b=base.build({kind:'charger',parts:{}}),v=spec.build({kind:'charger',parts:{}});
 for(const [n,g] of geometries(b))assert.deepEqual(triangles(g),triangles(new Map(geometries(v)).get(n)),n);
 for(const n of ['string','stringL']){assert.equal(v.parts[n].mat,'body');assert.equal(b.parts[n].mat,'ink');assert.deepEqual(v.parts[n].pivot.toArray(),b.parts[n].pivot.toArray());}
 assert.equal(spec.animate,base.animate);assert.deepEqual(v.bowCfg,b.bowCfg);assert.deepEqual(v.muzzle.toArray(),b.muzzle.toArray());
});
test('Undercover Sorella partitions shaft/check lines without geometry duplication or rig drift',async()=>{
 const f=await production(),spec=f.VARIANT_MODELS.Shelter_Compact_01,base=f.BR.MODELS[spec.baseId];
 const b=base.build({kind:'shooter',parts:{}}),v=spec.build({kind:'shooter',parts:{}});
 assert.deepEqual(geometries(b).flatMap(([,g])=>triangles(g)).sort(),geometries(v).flatMap(([,g])=>triangles(g)).sort());
 assert.ok(v.ink.index.count>b.ink.index.count);assert.equal(v.parts.canopyInk.mat,'ink');assert.equal(v.parts.canopy.mat,'body');
 assert.deepEqual(v.parts.canopyInk.pivot.toArray(),v.parts.canopy.pivot.toArray());assert.equal(spec.animate,base.animate);
 assert.deepEqual(v.muzzle.toArray(),b.muzzle.toArray());
});
test('Heavy Deco adds only24 low-poly rhinestones without modifying underlying weapon triangles or ink',async()=>{
 const f=await production(),spec=f.VARIANT_MODELS.Spinner_Standard_01,base=f.SP.MODELS.splatling;
 const fresh=()=>({kind:'splatling',parts:{},gripL:{pos:new f.THREE.Vector3(0,0,.1),handZ:new f.THREE.Vector3(0,0,1),handY:new f.THREE.Vector3(0,1,0)}});
 const b=base.build(fresh()),v=spec.build(fresh()),counts=new Map();for(const t of triangles(v.body))counts.set(t,(counts.get(t)||0)+1);
 for(const t of triangles(b.body)){assert.ok(counts.get(t)>0);counts.set(t,counts.get(t)-1);}
 assert.equal(v.body.index.count-b.body.index.count,24*8*3);assert.deepEqual(triangles(v.ink),triangles(b.ink));
 assert.deepEqual(v.muzzle.toArray(),b.muzzle.toArray());assert.equal(spec.animate,base.animate);
 const total=geometries(v).reduce((n,[,g])=>n+g.index.count/3,0);assert.ok(total<=16000,'existing16k budget');
});
