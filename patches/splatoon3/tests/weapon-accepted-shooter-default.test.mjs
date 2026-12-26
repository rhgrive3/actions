import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {fixture} from './source-fixture.mjs';
const f=await fixture({fullRuntime:true,productionComposition:true,includeCharacter:true,realProjectiles:true,vmMathRandom:()=>.5,extraExports:"export {setWeaponAppearance,selectedWeaponAppearance} from './patches/splatoon3/runtime/weapon-appearance.mjs';export * as R from './patches/splatoon3/runtime/weapon-models/registry.mjs';export {ALTERNATE_WEAPON_KITS} from './patches/splatoon3/runtime/alternate-weapon-kits-data.mjs';export {installMainWeaponCatalogRuntime} from './patches/splatoon3/runtime/main-weapon-catalog.mjs';"});
f.installMainWeaponCatalogRuntime(f.installedRuntime,f.profile);
const {G,THREE,R}=f;
const floor={id:0,solid:true,grate:false,faces:[-1,-1,-1,-1,-1,-1],center:new THREE.Vector3(0,-1,0),half:new THREE.Vector3(100,1,100),axes:[new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,1)],aabbMin:new THREE.Vector3(-100,-2,-100),aabbMax:new THREE.Vector3(100,0,100)};
G.level={...G.level,blocks:[floor],queryBlocks(_x,_z,_xx,_zz,out){out.length=0;out.push(0);return out;}};G.physics=new f.installedRuntime.Physics(G.level);
const cases=[['Shooter_Expert_01','s3-shooter-expert'],['Shooter_QuickLong_01','s3-shooter-quicklong'],['Shooter_Long_01','s3-shooter-long']];

const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const vec=x=>Array.from(x.toArray());
function assertSame(a,b,label){assert.ok(isDeepStrictEqual(a,b),label);}
function snapshot(w,color,near){
 assert.equal(w.near,near,'actual near/far mode');assert.equal(w.body.visible,near);assert.equal(w.ink.visible,near);assert.equal(w.bodyFar.visible,!near);assert.equal(w.inkFar.visible,!near);
 assertSame(vec(w.ink.material.color),color,'owner ink');assertSame(vec(w.inkFar.material.color),color,'far owner ink');
 const materialState=m=>({type:m.type,color:m.color?vec(m.color):null,emissive:m.emissive?vec(m.emissive):null,opacity:m.opacity,transparent:m.transparent,depthWrite:m.depthWrite,vertexColors:m.vertexColors,side:m.side,roughness:m.roughness,metalness:m.metalness,uniforms:m.userData.u?Object.fromEntries(Object.entries(m.userData.u).map(([k,v])=>[k,v.value])):null});
 const allParts=Object.entries(w.parts);if(w.parts.variantSkin){assertSame(vec(w.parts.variantSkin.matrixWorld),vec(w.parts.can.matrixWorld),'fixed skin follows actual can');assert.equal(w.parts.variantSkin.visible,w.parts.can.visible);}const parts=allParts.filter(([k])=>k!=='variantSkin');assert.ok(parts.length);const matrices=[w.pivot,...parts.map(([,p])=>p)].map(p=>{assert.ok(p.matrixWorld);const v=vec(p.matrixWorld);assert.equal(v.length,16);assert.ok(v.every(Number.isFinite));return v;});
 const owners=parts.filter(([,p])=>p.userData.mat==='ink').map(([k,p])=>{assertSame(vec(p.userData.mesh.material.color),color,'part owner '+k);return k;});
 if(w.coil)assertSame(vec(w.coil.emissive),color,'owner coil');
 const muzzle=vec(w.muzzle.getWorldPosition(new THREE.Vector3()));assert.ok(muzzle.every(Number.isFinite));
 return{matrices,muzzle,near,parts:parts.map(([k,p])=>[k,p.visible,materialState(p.userData.mesh.material)]),owners,ink:materialState(w.ink.material),inkFar:materialState(w.inkFar.material),coil:w.coil?materialState(w.coil):null,ps:Array.from(w.ps||[]),left:w.left?snapshot(w.left,color,near):null};
}
function trackedDisposal(ch){const owned=new Set(),shared=new Set();for(let w=ch.weapon;w;w=w.left){for(const m of w.lamps)owned.add(m);if(w.coil)owned.add(w.coil);for(const p of [w.body,w.ink,w.bodyFar,w.inkFar,...Object.values(w.parts).map(p=>p.userData.mesh)]){shared.add(p.geometry);if(!owned.has(p.material))shared.add(p.material);}}const counts=new Map([...owned,...shared].map(x=>[x,0])),listeners=[];for(const x of counts.keys()){const cb=()=>counts.set(x,counts.get(x)+1);x.addEventListener('dispose',cb);listeners.push([x,cb]);}return()=>{for(const x of owned)assert.equal(counts.get(x),1,'owned material released once');for(const x of shared)assert.equal(counts.get(x),0,'shared geometry/material kept alive');for(const[x,cb]of listeners)x.removeEventListener('dispose',cb);return{owned:owned.size,shared:shared.size};};}
assert.equal(R.registeredWeaponModels().length,65);for(const [row] of cases)assert.ok(R.registeredWeaponVariantModels().includes(row),'accepted default '+row);assert.equal(R.registeredWeaponVariants().length,95);
function projectile(p,serial){
 const c=p.catalog,d=c?.descriptor;const value={serial,type:p.type,wid:p.wid,team:p.team,age:p.age,life:p.life,delay:p.delay,pos:vec(p.pos),vel:vec(p.vel),radius:p.radius,damage:p.damage,size:p.size,seed:p.seed,ghost:p.ghost,meta:p.inkMeta?JSON.parse(JSON.stringify(p.inkMeta)):null,unit:d?.unit,index:c?.index,key:d?.key,phase:c?.phase,travel:c?.travel};
 for(const v of [...value.pos,...value.vel,value.life,value.radius])assert.ok(Number.isFinite(v),'finite projectile field');return value;
}
for(const[row,baseId]of cases)test(row+' accepted default preserves manual geometry, native firing, HOLD, owner and cleanup',()=>{
 const kit=f.ALTERNATE_WEAPON_KITS.find(k=>k.main===row);assert.ok(kit);assert.equal(kit.baseId,baseId);assert.equal(R.weaponVariantSpec(row).baseId,baseId);assert.equal(R.weaponDefaultAppearance(kit.id),row);assert.equal(R.weaponModelKey(kit.id),row);assert.equal(R.weaponBaseModelId(row),baseId);assert.equal(R.weaponModelSpec(kit.id),R.weaponVariantSpec(row));const hold={pos:[1,2,3],nested:{a:1}};assert.equal(R.weaponHold(kit.id,hold),R.weaponHold(baseId,hold));assert.equal(R.weaponHold(row,hold),R.weaponHold(kit.id,hold));assert.equal(R.weaponNeedsNativeCarry(kit.id),R.weaponNeedsNativeCarry(baseId));assert.equal(R.weaponFamilyPose(kit.id),R.weaponFamilyPose(baseId));assert.equal(R.weaponFamilyTrigger(kit.id),R.weaponFamilyTrigger(baseId));
 for(const team of[0,1]){const traces=[];
  for(const selection of['default','manual']){const id=row;f.setWeaponAppearance(kit.id,selection==='default'?'':row,null);assert.equal(f.selectedWeaponAppearance(kit.id,null),id);G.projectiles.clear();G.scene=new THREE.Scene();G.camera=new THREE.PerspectiveCamera(60,1,.1,100);G.camera.position.set(0,2,2);G.camera.updateMatrixWorld();G.actors=[];G.time=0;
   const a=new f.Actor({team,weapon:kit.id,isLocal:true,CharacterClass:f.Character,style:{hair:0,skin:2,outfit:0,eyes:0}}),ch=a.character;let born=0,frame=-1;const births=[],paints=[],serials=new WeakMap(),push=G.projectiles._push,splat=G.paint.splat;G.projectiles._push=function(p,...args){assert.equal(p.owner,a);assert.equal(p.team,team);serials.set(p,++born);births.push({frame,...projectile(p,born)});return push.call(this,p,...args);};G.paint.splat=function(at,r,owner,options){assert.equal(owner,team);if(options?.claimOwner)assert.equal(options.claimOwner,a);paints.push({frame,at:vec(at),radius:r,team:owner,kind:options?.kind});return splat.call(this,at,r,owner,options);};let cleanup;
   try{ch.actor=a;ch.onEvent=null;G.actors=[a];G.scene.add(ch.root);a.form='kid';a.kidT=10;a.grounded=a.ground.hit=true;a.pos.set(0,0,0);a.vel.set(0,0,0);assert.equal(a.isLocal,true);assert.equal(ch.weaponModel,R.weaponModelKey(kit.id));assert.equal(ch.weaponAppearanceModel,id);assert.equal(ch.weapon.def.modelId,baseId);if(id===row)assert.equal(ch.weapon.def.modelVariantId,row);assert.equal(!!ch.weapon.left,false);assert.ok(ch.weapon.parts.trigger,'actual moving trigger');assert.ok(ch.weapon.parts.can,'actual can');if(row==='Shooter_Long_01')assertJetFixedNozzle(ch.weapon.def);cleanup=trackedDisposal(ch);
    const color=vec(G.teamColors[team]),part=ch.weapon.parts.trigger,initial=[...vec(part.position),...vec(part.quaternion),...vec(part.scale)],can=ch.weapon.parts.can,canInitial=[...vec(can.position),...vec(can.quaternion),...vec(can.scale)],trace=[];let moved=false,canMoved=false,nearTicks=0,farTicks=0,advanced=false;
    const geometry=digestGeometry(ch.weapon);
    for(frame=0;frame<360;frame++){const near=frame<120||frame>=240;if(frame===0||frame===120||frame===240)ch.setLod(near?'game':'far');G.camera.position.set(0,2,near?2:40);G.camera.updateMatrixWorld();a.intent.fire=frame>=15&&frame<260;G.time+=1/60;a.update(1/60);G.projectiles.update(1/60);ch.root.updateMatrixWorld(true);assert.equal(ch.inWorld,true);near?nearTicks++:farTicks++;
     canMoved ||= !isDeepStrictEqual(canInitial,[...vec(can.position),...vec(can.quaternion),...vec(can.scale)]);moved ||= !isDeepStrictEqual(initial,[...vec(part.position),...vec(part.quaternion),...vec(part.scale)]);const pose=Array.from(ch.P);assert.ok(pose.length&&pose.every(Number.isFinite));const shots=G.projectiles.list.map(p=>projectile(p,serials.get(p)));advanced ||= shots.some(p=>p.age>0&&p.pos.some((v,k)=>v!==births[p.serial-1]?.pos[k]));trace.push({pose,weapon:snapshot(ch.weapon,color,near),ink:a.ink,born,sinceShoot:a.weaponRunner.sinceShoot,firingT:a.weaponRunner.firingT,shots});
    }
    const mainBirths=births.filter(p=>p.key==='normal'||p.key==='variable');assert.ok(mainBirths.length>=2,'multiple native shots');
    const modes=Object.fromEntries([...new Set(mainBirths.map(p=>p.key))].map(key=>[key,mainBirths.filter(p=>p.key===key).length]));
    assertSame(Object.keys(modes),['normal'],'ordinary shooter uses normal mode');
    assert.ok(moved,'native trigger really moves');assert.ok(canMoved,'native can really moves in its local frame');assert.ok(advanced,'real Projectiles.update advances ballistics');assert.ok(trace.some(x=>x.pose.some(v=>v!==0)));assert.ok(trace.some(x=>x.ink<100),'native ink payment');assert.equal(nearTicks,240);assert.equal(farTicks,120);a.weaponRunner.reset();a._finishFrame(0);ch.root.updateMatrixWorld(true);trace.push({reset:snapshot(ch.weapon,color,true)});assert.ok(paints.length>0,'real projectiles produce paint');traces.push({trace,births,paints,geometry});const summary={row,kit:kit.id,name:kit.name,id,selection,geometry,team,ticks:360,born,mainBirths:mainBirths.length,modes,paintCalls:paints.length,moved,canMoved,advanced,nearTicks,farTicks,traceSHA256:hash({trace,births,paints})};console.log(JSON.stringify(summary));
   }finally{G.projectiles._push=push;G.paint.splat=splat;G.scene.remove(ch.root);ch.dispose();G.projectiles.clear();G.actors=[];assert.equal(ch.root.parent,null);assert.equal(G.projectiles.list.length,0);if(cleanup)console.log(JSON.stringify({row,id,team,cleanup:cleanup()}));f.setWeaponAppearance(kit.id,'',null);assert.equal(f.selectedWeaponAppearance(kit.id,null),row);}
  }assertSame(traces[0],traces[1],'default/manual geometry and entire native shot and paint trace');
 }
});

function nonDegenerateTriangles(g){const p=g.attributes.position,ix=g.index?.array;let count=0;for(let i=0;i<(ix?.length??p.count);i+=3){const ids=[0,1,2].map(j=>ix?ix[i+j]:i+j),v=ids.map(k=>[p.getX(k),p.getY(k),p.getZ(k)]);assert.ok(v.flat().every(Number.isFinite));const a=v[1].map((x,k)=>x-v[0][k]),b=v[2].map((x,k)=>x-v[0][k]);if(Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])>0)count++;}return count;}
function assertJetFixedNozzle(def){
 // The reviewed Custom Jet stock tip in the #2365 composition is saturated
 // yellow, not team ink. Keep exact rendered ownership and the old triangle budget.
 const fixed=def.variantFixedInk;
 assert.equal(nonDegenerateTriangles(def.ink),0,'no visible owner-ink geometry');
 assert.equal(fixed.length,1);
 assert.deepEqual({...fixed[0]},{source:'ink',target:'body',triangleCount:884,color:'#f0d740',material:1});
 const {color,aMat}=def.body.attributes, ix=def.body.index.array;
 const expected=Array.from(new Float32Array(vec(new THREE.Color('#f0d740'))));
 const nozzle=i=>aMat.getX(i)===1&&[color.getX(i),color.getY(i),color.getZ(i)].every((v,k)=>v===expected[k]);
 let triangles=0;
 for(let i=0;i<ix.length;i+=3)if(nozzle(ix[i])&&nozzle(ix[i+1])&&nozzle(ix[i+2]))triangles++;
 assert.equal(triangles,884,'all rendered fixed-yellow satin triangles, including source degenerates');
}
test('Shooter_Long_01 fixed yellow witness rejects a changed rendered nozzle vertex',()=>{
 const d=R.weaponVariantSpec('Shooter_Long_01').build({kind:'shooter',parts:{}});
 assertJetFixedNozzle(d);
 const {color,aMat}=d.body.attributes, yellow=Array.from(new Float32Array(vec(new THREE.Color('#f0d740'))));
 const i=d.body.index.array.find(j=>aMat.getX(j)===1&&[color.getX(j),color.getY(j),color.getZ(j)].every((v,k)=>v===yellow[k]));
 assert.ok(i!==undefined);
 color.setX(i,.13);
 assert.throws(()=>assertJetFixedNozzle(d),/rendered fixed-yellow/);
});
function digestGeometry(w){
 const d=w.def,geos=[['body',d.body],['ink',d.ink],['glow',d.glow],...Object.entries(d.parts||{}).map(([k,p])=>['def:'+k,p.src]),['bodyNear',w.body.geometry],['inkNear',w.ink.geometry],['bodyFar',w.bodyFar.geometry],['inkFar',w.inkFar.geometry],...Object.entries(w.parts).map(([k,p])=>['part:'+k,p.userData.mesh.geometry])];
 const h=crypto.createHash('sha256');for(const[n,g]of geos){h.update(n);if(!g){h.update('none');continue;}for(const[k,a]of Object.entries(g.attributes)){h.update(JSON.stringify([k,a.itemSize,a.normalized,a.array.constructor.name]));h.update(Buffer.from(a.array.buffer,a.array.byteOffset,a.array.byteLength));}if(g.index){const a=g.index;h.update(JSON.stringify(['index',a.itemSize,a.normalized,a.array.constructor.name]));h.update(Buffer.from(a.array.buffer,a.array.byteOffset,a.array.byteLength));}h.update(JSON.stringify(g.groups));}return h.digest('hex');
}

for(const[row,baseId]of cases)test(row+' explicit Base override remains separate from the new kit default',()=>{
 const kit=f.ALTERNATE_WEAPON_KITS.find(k=>k.main===row);f.setWeaponAppearance(kit.id,baseId,null);assert.equal(f.selectedWeaponAppearance(kit.id,null),baseId);
 const ch=new f.Character({team:0,weapon:kit.id,isLocal:true});
 try{assert.equal(ch.weaponAppearanceModel,baseId);assert.equal(ch.weapon.def.modelId,baseId);assert.equal(ch.weapon.def.modelVariantId,undefined);assert.ok(ch.weapon.parts.trigger);}finally{ch.dispose();f.setWeaponAppearance(kit.id,'',null);}assert.equal(f.selectedWeaponAppearance(kit.id,null),row);
});
