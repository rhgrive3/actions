import test from 'node:test';import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
let promise;const load=()=>promise??=fixture({fullRuntime:true,productionComposition:true,includeCharacter:true,realProjectiles:true,vmMathRandom:()=>.5,extraExports: "export {weaponModelSpec,registeredWeaponVariantModels,weaponFamilyPose} from './patches/splatoon3/runtime/weapon-models/registry.mjs';export {ALTERNATE_WEAPON_KITS} from './patches/splatoon3/runtime/alternate-weapon-kits-data.mjs';export {getWeaponDef,animateWeapon} from './inkwave-public/src/game/character-weapons.js';export {getInkMaterial,getPlasticMaterial} from './inkwave-public/src/game/character-mats.js';"});
const cases=[["charcoal", "Saber_Heavy_01", "s3-saber-heavy", [["#f3f4e8", "#20212e"], ["#67b9db", "#c8a64d"], ["#dde9e6", "#4b4b5e"], ["#92dcca", "#20212e"]]], ["stamper-nouveau", "Saber_Normal_01", "s3-saber-normal", null], ["wiper-rust", "Saber_Lite_02", "s3-saber-lite", [["#191c20", "#815c40"]]], ["stickerz", "Saber_Normal_02", "s3-saber-normal", null]];
const geo=g=>g?JSON.stringify({a:Object.fromEntries(Object.entries(g.attributes).map(([n,a])=>[n,Array.from(a.array)])),index:Array.from(g.index.array),groups:g.groups}):null;
for(const[name,id,baseId,palette]of cases.filter(row=>row[3]))test(name+' changes only source-proven fixed color surfaces and preserves native geometry and ownership',async()=>{
 const f=await load();
 const base=f.weaponModelSpec(baseId),spec=f.weaponModelSpec(id),fresh=()=>({kind:'charger',parts:{}}),a=base.build(fresh()),b=spec.build(fresh()),c=spec.build(fresh());
 assert.equal(spec.animate,base.animate);assert.equal(spec.hold,base.hold);for(const k of ['muzzle','gripL','bowCfg'])assert.deepEqual(b[k],a[k]);assert.equal(geo(b.ink),geo(a.ink));assert.equal(geo(b.glow),geo(a.glow));
 const pairs=palette.map(([a,b])=>[new f.THREE.Color(a),new f.THREE.Color(b)]),counts=Array(pairs.length).fill(0);
 const channels=d=>[['body',d.body,'body'],...Object.entries(d.parts).map(([n,p])=>[n,p.src,p.mat])];const old=channels(a),next=channels(b),again=channels(c);assert.deepEqual(old.map(x=>[x[0],x[2]]),next.map(x=>[x[0],x[2]]));
 for(let j=0;j<old.length;j++){const[n,g,mat]=old[j],h=next[j][1];assert.equal(g.attributes.position.count,h.attributes.position.count);assert.deepEqual(Array.from(g.index.array),Array.from(h.index.array));assert.deepEqual(g.groups,h.groups);assert.equal(geo(h),geo(again[j][1]));for(const[k,attr]of Object.entries(g.attributes)){if(k!=='color'){assert.deepEqual(Array.from(attr.array),Array.from(h.attributes[k].array));continue;}const actual=h.attributes.color;for(let i=0;i<attr.count;i++){let index=(mat==='body'&&n==='body')?pairs.findIndex(([v])=>Math.abs(attr.getX(i)-v.r)<1e-6&&Math.abs(attr.getY(i)-v.g)<1e-6&&Math.abs(attr.getZ(i)-v.b)<1e-6):-1;const expected=index<0?[attr.getX(i),attr.getY(i),attr.getZ(i)]:[pairs[index][1].r,pairs[index][1].g,pairs[index][1].b];if(index>=0)counts[index]++;for(let axis=0;axis<3;axis++)assert.ok(Math.abs(actual.array[i*3+axis]-expected[axis])<1e-6,n+' exact color ownership');}}if(n!=='body'){assert.deepEqual(b.parts[n].pivot,a.parts[n].pivot);assert.equal(b.parts[n].mat,a.parts[n].mat);}}
 assert.ok(counts.every(n=>n>0),'every source palette key must reach real authored surface');assert.equal(geo(base.build(fresh()).body),geo(a.body),'base retained');
 console.log(JSON.stringify({id,changedVerticesBySourceColor:counts,addedVertices:0,addedDrawParts:0}));
});
test('both Stamper finishes share the reconstructed hardware, exact channels and deterministic per-surface colors',async()=>{
 const f=await load(),base=f.weaponModelSpec('s3-saber-normal'),fresh=()=>({kind:'charger',parts:{}});
 const a=base.build(fresh()), shape=g=>Object.fromEntries(Object.entries(g.attributes).filter(([k])=>k!=='color').map(([k,v])=>[k,Array.from(v.array)]));
 function colors(g){const a=g.attributes.color, names=new Set();for(let i=0;i<a.count;i++)names.add(new f.THREE.Color(a.getX(i),a.getY(i),a.getZ(i)).getHexString());return names;}
 for(const [row,required] of [['Saber_Normal_01',['eeeae1','41693b','578747','8d211e']],['Saber_Normal_02',['dbe94a','343136','ae6b9b','70c6ce']]]){
  const spec=f.weaponModelSpec(row),b=spec.build(fresh()),repeat=spec.build(fresh());
  assert.equal(spec.hold,base.hold);assert.equal(spec.animate,base.animate);
  for(const k of ['muzzle','gripR','gripL'])assert.deepEqual(b[k],a[k]);
  assert.deepEqual(Object.keys(b.parts),Object.keys(a.parts));assert.equal(geo(a.ink),geo(b.ink));
  const before=shape(a.body),candidate=shape(b.body);
  if(row==='Saber_Normal_02'){
   // Stickerz may rearrange only the existing flat plate print vertices.
   // It may not replace the stamped shell, tread, grip, or any material.
   assert.equal(candidate.position.length,before.position.length);
   let moved=0;
   for(let i=0;i<candidate.position.length;i+=3){
    const prior=before.position.slice(i,i+3),next=candidate.position.slice(i,i+3);
    if(prior.every((x,k)=>x===next[k]))continue;
    const onFace=x=>Math.abs(Math.abs(x)-.03343)<1e-6||Math.abs(Math.abs(x)-.03360)<1e-6;
    assert.ok(onFace(prior[0])&&next[0]===prior[0],'changed vertex belongs on its original print plane');
    assert.ok(next[2]>.070&&next[2]<.341&&Math.abs(next[1])<.041,'printed decal is inside the face envelope');
    moved++;
   }
   assert.equal(moved,204,'all twelve old print groups get the asymmetric art, and no other vertices move');
   candidate.position=before.position;
  }
  assert.deepEqual(candidate,before);assert.deepEqual(b.body.index.array,a.body.index.array);
  assert.equal(geo(b.body),geo(repeat.body));assert.notEqual(geo(b.body),geo(a.body));
  const found=colors(b.body);for(const color of required)assert.ok(found.has(color),row+' is missing '+color);
 }
 assert.equal(geo(a.body),geo(base.build(fresh()).body),'alternate recipes did not mutate base');
});
for(const[name,id,baseId]of cases)test(id+' official alias and canonical metadata execute nonzero native Splatana pose for both teams',async()=>{
 const f=await load(),spec=f.weaponModelSpec(id),kit=f.ALTERNATE_WEAPON_KITS.find(k=>k.main===id);assert.ok(kit);assert.ok(f.registeredWeaponVariantModels().includes(id));assert.equal(f.weaponModelSpec(kit.id),spec);assert.equal(spec.sourceRow,id);assert.equal(spec.baseId,baseId);const d=f.getWeaponDef(kit.id),base=f.getWeaponDef(baseId);assert.equal(d.modelId,baseId);assert.equal(d.modelVariantId,id);
 let states=0,nonzero=0;const basePose=f.weaponFamilyPose(baseId),variantPose=f.weaponFamilyPose(kit.id);assert.equal(typeof basePose,'function');assert.equal(typeof variantPose,'function');
 for(const hex of ['#f35b2c','#427bef']){const color=new f.THREE.Color(hex),a=f.Character.prototype._weaponInstance.call({color},base,false),b=f.Character.prototype._weaponInstance.call({color},d,false);assert.equal(b.body.material,a.body.material);assert.equal(b.bodyFar.material,f.getPlasticMaterial());assert.equal(b.ink.material,f.getInkMaterial(color));assert.equal(b.inkFar.material,f.getInkMaterial(color));
 for(const hz of [30,60,120]){const runner={charge:0,catalogState:{}},ch=(key,w)=>({weaponModel:key,weapon:w,kidForm:true,dance:false,wSub:0,P:new Float32Array(512),_runner:()=>runner}),x=ch(baseId,a),y=ch(id,b);for(let i=0;i<hz*3;i++){const t=i/hz;runner.charge=t<1?Math.min(1,t*2):0;runner.catalogState.pending=t>=1&&t<1.05;runner.catalogState.melee=t>=1.05&&t<1.3;x.kidForm=y.kidForm=!(t>2&&t<2.1);x.dance=y.dance=t>2.3&&t<2.4;x.wSub=y.wSub=t>2.6&&t<2.7?1:0;x.P.fill(0);y.P.fill(0);basePose(x,1/hz,{},f.CHARACTER_CHANNELS);variantPose(y,1/hz,{},f.CHARACTER_CHANNELS);assert.deepEqual(y.P,x.P);assert.ok(y.P.every(Number.isFinite));if(y.P.some(v=>v!==0))nonzero++;const st={t,dt:1/hz,near:true,color,hand:0,charge:runner.charge,full:runner.charge>=.99,firing:!!runner.catalogState.melee,sinceShoot:99,sinceRelease:99};f.animateWeapon(a,st);f.animateWeapon(b,st);for(const n of Object.keys(a.parts)){a.parts[n].updateMatrixWorld(true);b.parts[n].updateMatrixWorld(true);assert.deepEqual(b.parts[n].matrixWorld.elements,a.parts[n].matrixWorld.elements);assert.ok(b.parts[n].matrixWorld.elements.every(Number.isFinite));}states++;}}
 }assert.equal(states,1260);assert.ok(nonzero>0,'canonical selected variant actually applies native family pose');
});
