import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { BRELLA_APERTURE } from '../runtime/brella-aperture.mjs';
const IDS = ['s3-shelter-normal','s3-shelter-wide','s3-shelter-focus'];
const MUZZLE = [.62,.872,.622], LEFT = [.18,.16,.17];
let promise;
const prod = () => promise ??= fixture({fullRuntime:true,includeCharacter:true,productionComposition:true,realProjectiles:true,
  extraExports:"export { getWeaponDef } from './inkwave-public/src/game/character-weapons.js';\nexport * as REG from './patches/splatoon3/runtime/weapon-models/registry.mjs';\nexport { installMainWeaponCatalogRuntime } from './patches/splatoon3/runtime/main-weapon-catalog.mjs';"})
  .then(f=>{f.installMainWeaponCatalogRuntime(f.installedRuntime,f.profile);return f;});
test('the rebuilt Undercover has a full curled stock and an asymmetric shield, at its family handhold and original muzzle',async()=>{
  const f=await prod(),id='s3-shelter-compact',d=f.getWeaponDef(id);
  assert.deepEqual(Array.from(d.muzzle.toArray()),[0,.075,.605]);
  assert.deepEqual(Array.from(d.gripR.pos.toArray()),[0,0,0]);
  assert.deepEqual(Array.from(d.gripL.pos.toArray()),[0,.075,.18]);
  assert.deepEqual(Array.from(d.parts.canopy.pivot.toArray()),[0,.075,.58]);
  assert.equal(typeof f.REG.weaponModelSpec(id).pose,'function','the Undercover uses the shared Brella hold');
  assert.equal(d.detachedCanopyInk,undefined,'no detach route added');
  const body=d.bodyStatic.attributes.position;let x=-Infinity,z=Infinity;
  for(let i=0;i<body.count;i++)if(body.getY(i)<-.065){x=Math.max(x,body.getX(i));z=Math.min(z,body.getZ(i));}
  assert.ok(x>.077 && z<-.123,'the new visible hook actually curls out and back below the unchanged grip');
  const cloth=d.parts.canopy.geo.attributes.position;
  let upperDepth=Infinity,lowerDepth=Infinity;
  for(let i=0;i<cloth.count;i++){
    const y=cloth.getY(i),z=cloth.getZ(i);
    if(y>.027)upperDepth=Math.min(upperDepth,z);
    if(y<-.027)lowerDepth=Math.min(lowerDepth,z);
  }
  assert.ok(Number.isFinite(upperDepth)&&Number.isFinite(lowerDepth));
  assert.ok(upperDepth-lowerDepth>.16,'real cloth depth is no longer mirror-symmetric');
});
test('rebuilt canopies preserve grips, shot sockets, merged geometry and cached definitions',async()=>{
  const f=await prod(),report=[];
  for(let i=0;i<IDS.length;i++){
    const id=IDS[i],d=f.getWeaponDef(id);assert.equal(f.getWeaponDef(id),d);
    assert.deepEqual(Array.from(d.muzzle.toArray()),[0,.075,MUZZLE[i]]);assert.deepEqual(Array.from(d.gripL.pos.toArray()),[0,.075,LEFT[i]]);
    let triangles=0,bytes=0;
    for(const g of[d.body,d.ink]){
      triangles+=g.index.count/3;bytes+=g.index.array.byteLength;assert.equal(g.groups.length,0,'one material class per merged draw');
      for(const a of Object.values(g.attributes)){bytes+=a.array.byteLength;for(const v of a.array)assert.ok(Number.isFinite(v));}
    }
    assert.ok(triangles<=10000,id+' model triangle budget '+triangles);assert.ok(bytes<=300000,id+' rest-geometry budget '+bytes);
    for(const name of['trigger','bolt','can','led','canopy'])assert.ok(d.parts[name],id+' channel '+name);
    // Every visible canopy has separate paper/cloth colour and framing parts.
    assert.ok(d.parts.canopy.geo.index.count>300);assert.ok((d.parts.canopyInk?.geo||d.inkStatic).index.count>300);
    report.push({id,triangles,bytes});
  }
  console.log('BRELLA_REBUILD_METRICS '+JSON.stringify(report));
});
test('Tenta folded cloth keeps hand clearance, and its actual open surface and raised rails have the rebuilt depth',async()=>{
  const f=await prod(),T=f.THREE,id='s3-shelter-wide',d=f.getWeaponDef(id);
  const mat=new T.MeshBasicMaterial({side:T.DoubleSide});
  const parts=Object.fromEntries(['canopy','canopyInk'].map(key=>{
    const p=d.parts[key],m=new T.Mesh(p.geo,mat);m.position.copy(p.pivot);return [key,m];
  }));
  try{
    const w={def:d,parts,ps:{bo:1,bv:1}},animate=f.REG.weaponModelSpec(id).animate;
    animate(w,{dt:0,runner:{catalogState:{canopy:{open:true,launched:false}}}});
    const meshes=Object.values(parts),bounds=new T.Box3(),ray=new T.Raycaster();
    for(const m of meshes){m.updateMatrixWorld(true);bounds.expandByObject(m,true);}
    assert.ok(bounds.max.z-bounds.min.z>.35,'the new deep roof and frame are real 3D geometry');
    assert.ok(bounds.min.x>-1.55&&bounds.max.x<1.55,'maximum width stays in the old envelope');
    for(const [x,y,z] of [[0,.67,.68],[1.26,.79,.66]]){
      ray.set(new T.Vector3(x,d.parts.canopy.pivot.y+y,2),new T.Vector3(0,0,-1));
      const hit=ray.intersectObjects(meshes,false)[0];
      assert.ok(hit && hit.point.z<z && hit.point.z>.54,'the actual inner/diagonal eave has measurable rear fall-off');
    }
    w.ps.bo=0;animate(w,{dt:0,runner:{catalogState:{canopy:{open:false,launched:false}}}});
    const v=new T.Vector3(),axis=d.gripR.handZ;
    for(const m of meshes){
      m.updateMatrixWorld(true);
      const p=m.geometry.attributes.position;
      for(let i=0;i<p.count;i++){
        v.fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld).sub(d.gripR.pos);
        const y=v.dot(axis);if(y<-.040||y>.033)continue;
        assert.ok(v.addScaledVector(axis,-y).length()>.018,'no folded cloth vertex enters the hand socket');
      }
    }
  }finally{mat.dispose();}
});
test('the recycled catch is actually proud of its steel rim on both kits, at the original lamp pivot',async()=>{
  const f=await prod();
  for(const id of ['s3-shelter-focus','s3-shelter-focus-01']){
    const d=f.getWeaponDef(id),lamp=d.parts.led,a=lamp.geo.attributes.position;
    assert.deepEqual(Array.from(lamp.pivot),[0,.075,.614]);
    const radial=Array.from({length:a.count},(_,i)=>Math.hypot(a.getX(i),a.getY(i)));
    const tip=Array.from({length:a.count},(_,i)=>a.getZ(i)+lamp.pivot.z);
    assert.ok(Math.max(...radial)>.036,'green/violet catch clears the recess');
    assert.ok(Math.max(...tip)>d.muzzle.z+.0106,'some of the real catch goes beyond the cover rather than glowing inside metal');
  }
});
test('30/60/120 Hz open, fold, launch, break and reappear remain read-only finite animations',async()=>{
  const f=await prod();
  for(const id of IDS)for(const hz of[30,60,120]){
    const d=f.getWeaponDef(id),parts={};for(const name of['canopy','canopyInk'])if(d.parts[name])parts[name]=new f.THREE.Object3D();
    const w={def:d,parts,ps:{},ink:new f.THREE.Object3D()},cloth=parts.canopyInk||w.ink;
    const step=(canopy,naked=0)=>{const cs=Object.freeze({canopy:canopy&&Object.freeze(canopy),naked});const st=Object.freeze({runner:Object.freeze({catalogState:cs}),dt:1/hz});for(let j=0;j<hz;j++){f.REG.weaponModelSpec(id).animate(w,st);for(const p of Object.values(parts))assert.ok(p.scale.toArray().every(Number.isFinite));}};
    step({open:true,launched:false});assert.ok(Math.abs(parts.canopy.scale.x-BRELLA_APERTURE[id].scale/.11)<.01,'current main aperture calibration');assert.equal(parts.canopy.visible,true);
    step({open:false,launched:false});assert.ok(parts.canopy.scale.x<1.001);
    step({open:true,launched:true});assert.equal(parts.canopy.visible,false);assert.equal(cloth.visible,false);
    step(null,3);assert.equal(parts.canopy.visible,false);
    step(null,0);assert.equal(parts.canopy.visible,true);assert.ok(parts.canopy.scale.x>.999&&parts.canopy.scale.x<1.001);
  }
});
test('all three real runners still emit, open shields, block hostile shots and launch at 30/60/120 Hz',async()=>{
  const f=await prod();f.G.physics.segment=(_a,_b,h)=>{h.hit=false;return h;};
  for(const id of IDS)for(const hz of[30,60,120]){
    f.G.projectiles.clear();f.G.actors=[];const a=f.make(id);a.form='kid';a.intent.fire=true;a.ink=100;
    let sawOpen=false,sawLaunch=false,hit=false;
    for(let j=0;j<7*hz;j++){
      const held=a.weaponRunner.catalogState?.canopy;
      f.G.time+=1/hz;a.ink=100;a.weaponRunner.update(1/hz,{fire:true,firePressed:j===0});
      if(held?.launched){sawLaunch=true;assert.notEqual(a.weaponRunner.catalogState.canopy,held);assert.equal(held.owner,a);assert.ok(held.remaining>0);}
      const c=a.weaponRunner.catalogState.canopy;
      if(c?.open&&!c.launched){sawOpen=true;if(!hit){const p=f.G.projectiles._new();p.team=1;p.damage=10;p.owner={remote:false};p.prev.copy(c.pos).add(new f.THREE.Vector3(0,0,3));p.pos.copy(c.pos).sub(new f.THREE.Vector3(0,0,3));const guard=f.G.projectiles.kitDefenseCandidate(p);assert.ok(guard,id+' live shield');const hp=c.hp;guard.onHit(p);assert.equal(c.hp,hp-10);hit=true;}}
      if(c?.launched)sawLaunch=true;
    }
    assert.ok(sawOpen&&sawLaunch&&hit,id+' lifecycle at '+hz);assert.ok(f.G.projectiles.list.some(p=>p.wid===id),id+' real shot');a.weaponRunner.reset();
  }
});

test('sustained guard matches the existing shield plane while walking, pitched and facing left/right',async()=>{
  const f=await prod(),{G,THREE}=f;G.scene=new THREE.Scene();G.physics=new f.Physics(G.level);G.level.queryBlocks=(_a,_b,_c,_d,o)=>{o.length=0;return o;};G.physics.segment=(_a,_b,h)=>{h.hit=false;return h;};
  const planes=[.5,.74,.525],rows=[];
  for(let i=0;i<IDS.length;i++)for(const [hz,yaw,speed,pitch]of[[30,-.8,1.4,.2],[60,0,0,0],[120,.8,1.4,-.15]]){
    const id=IDS[i],a=new f.Actor({team:0,weapon:id,isLocal:true,CharacterClass:f.Character,style:{hair:0,skin:2,outfit:0,eyes:0}}),ch=a.character;
    ch.actor=a;ch.onEvent=null;a.grounded=a.ground.hit=true;G.actors=[a];G.scene.add(ch.root);a.aimYaw=a.yaw=yaw;a.aimPitch=pitch;a.aimDir.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    let guardAt=null,count=0,maxAngle=0,maxCentre=0,maxGrip=0;
    for(let j=0;j<3*hz;j++){
      a.ink=100;a.intent.fire=true;a.vel.set(speed*Math.cos(yaw),0,-speed*Math.sin(yaw));a.pos.addScaledVector(a.vel,1/hz);
      G.time+=1/hz;a.weaponRunner.update(1/hz,{fire:true,firePressed:j===0});a._finishFrame(1/hz);ch.root.updateMatrixWorld(true);
      assert.ok([...ch.P].every(Number.isFinite));
      const c=a.weaponRunner.catalogState.canopy;
      if(c?.open&&!c.launched&&!a.anim.firing){
        guardAt??=j/hz;
        if(j/hz-guardAt>.20){
          count++;const dir=new THREE.Vector3(0,0,1).transformDirection(ch.weapon.off.matrixWorld),centre=new THREE.Vector3(0,.075,planes[i]).applyMatrix4(ch.weapon.off.matrixWorld);
          maxAngle=Math.max(maxAngle,Math.acos(Math.max(-1,Math.min(1,dir.dot(c.dir))))*180/Math.PI);maxCentre=Math.max(maxCentre,centre.distanceTo(c.pos));
          const C=f.CHARACTER_CHANNELS;if(ch.P[C.IKL]>.99)maxGrip=Math.max(maxGrip,ch.weapon.off.localToWorld(ch.weapon.def.handL.pos.clone()).distanceTo(ch.bones.handL.getWorldPosition(new THREE.Vector3())));
        }
      }
    }
    assert.ok(count>0,id+' sampled guard at '+hz);assert.ok(maxAngle<6,id+' shield normal '+maxAngle);assert.ok(maxCentre<.05,id+' shield plane offset '+maxCentre);assert.ok(maxGrip<.008,id+' hand contact '+maxGrip);
    rows.push({id,hz,yaw,speed,pitch,count,maxAngle,maxCentre,maxGrip});a.weaponRunner.reset();ch.dispose();G.scene.remove(ch.root);
  }
  assert.equal(typeof f.REG.weaponModelSpec('s3-shelter-compact').pose,'function','the Undercover Brella has the family hold; guardPose keeps skipping it (no GUARD_PLANE entry)');
  console.log('BRELLA_GUARD_ALIGNMENT '+JSON.stringify(rows));
});
