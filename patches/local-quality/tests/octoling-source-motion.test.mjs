import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('patched source swim timing and transforms match across species without replacing the Octopus', async () => {
  const f = await sourceLoadedActorFixture({ random: () => .4 });
  const {G,THREE:T}=f;
  function actor(species){
   const a=new f.Actor({team:0,name:'source parity '+species,isLocal:true,weapon:'shooter',CharacterClass:f.Character,style:{species,hair:0,skin:2,outfit:0,eyes:0}});
   a.nid=G.actors.length+30;a.character.actor=a;G.actors.push(a);G.scene.add(a.character.root);
   a.pos.set(0,0,0);a.grounded=a.ground.hit=true;a.ground.block=0;a.groundN.set(0,1,0);a.aimDir.set(0,0,1);a.aimPoint.set(0,1,20);
   a.character.onEvent=null;return a;
  }
  const approx=(a,b,label)=>assert(Math.abs(a-b)<1e-6,label+' '+a+' != '+b);
  let compared=0,geometry=0,changed=0,pupil=0;
  const seen=new Set();
  for(const hz of [30,120]){
   const pair=[];
   // The fixture loads SourceTextModule once; finish linking before building the second actor.
   for(const species of ['inkling','octoling']){const a=actor(species);pair.push(a);await a.character._sourceMotionLoader;await a.character.sourceMotion.ready;assert.equal(a.character.sourceMotion.status,'ready');}
   const [a,b]=pair.map(a=>a.character);
   assert.equal(a.squid.kind,'squid');assert.equal(b.squid.kind,'octopus-original');assert(b.sourceMotion.squidRig,'Octoling uses the shared source rig');
   for(const lod of ['hero','game','far']){
    for(const c of [a,b])c.setLod(lod);
    const geo=b.squid.body.geometry,p=geo.attributes.position,ix=geo.attributes.skinIndex,w=geo.attributes.skinWeight;
    assert(geo===b.squid.ghost.geometry);assert(b.squid.body.isSkinnedMesh);
    const limbs=new Set();
    for(let i=0;i<p.count;i++){let sum=0;for(let j=0;j<4;j++){let x=w.array[4*i+j];assert(x>=0&&x<=1);sum+=x;if(x>.1&&p.getY(i)<-.07)limbs.add(b.sourceMotion.squidRig.bank.bones[ix.array[4*i+j]].name);}approx(sum,1,'unit weights');geometry++;}
    assert([...limbs].filter(n=>n.startsWith('Sqd_arm')||n.startsWith('Sqd_leg')).length>=10);
    for(const [form,submerged,onGround,x,z,vy,seconds] of [
     ['kid',false,true,0,0,0,.4],['squid',true,true,0,0,0,.38],['squid',true,true,0,6,0,.38],
     ['squid',true,true,6,0,0,.38],['squid',true,true,-6,0,0,.38],['squid',true,true,0,0,0,.25],
     ['squid',false,true,0,0,0,.38],['squid',false,true,0,4,0,.3],['squid',false,false,0,6,4,.15],
     ['squid',false,false,0,6,-4,.15],['squid',false,true,0,0,0,.24],['kid',false,true,0,0,0,.3]
    ]){
     for(let j=0;j<Math.round(hz*seconds);j++){
      G.time+=1/hz;
      for(const actor of pair){actor.form=form;actor.submerged=submerged;actor.grounded=actor.ground.hit=onGround;actor.vel.set(x,vy,z);actor.pos.addScaledVector(actor.vel,1/hz);actor._finishFrame(1/hz);actor.character.root.updateMatrixWorld(true);}
      assert(a.sourceMotion.active&&b.sourceMotion.active);
      assert.equal(a.kid.visible,b.kid.visible);assert.equal(a.squidRoot.visible,b.squidRoot.visible);
      approx(a.sqScale,b.sqScale,'transition scale');
      if(a.sqScale>.001){
       const A=a.sourceMotion.debug.squid,B=b.sourceMotion.debug.squid;
       assert(A&&B);assert.equal(A.name,B.name);seen.add(A.name);approx(A.frame,B.frame,'clip frame');
       for(let k=0;k<3;k++){approx(a.squid.pivot.position.getComponent(k),b.squid.pivot.position.getComponent(k),'pivot position');approx(a.squidRoot.scale.getComponent(k),b.squidRoot.scale.getComponent(k),'body scale');}
       assert(Math.abs(a.squid.pivot.quaternion.dot(b.squid.pivot.quaternion))>1-1e-7);
       assert.equal(a.squid.ghost.visible,b.squid.ghost.visible);assert(b.u.uWig.value.lengthSq()===0);
       const v=new T.Vector3().fromBufferAttribute(p,0),start=v.clone();b.squid.body.applyBoneTransform(0,v);assert(v.toArray().every(Number.isFinite));if(v.distanceTo(start)>1e-5)changed++;
       const dp=b.squid.dark.geometry.attributes.position, ep=b.squid.eyes.geometry.attributes.position;
       if(dp.count&&ep.count){const w0=new T.Vector3().fromBufferAttribute(dp,0);assert(w0.toArray().every(Number.isFinite));pupil++;}
       compared++;
      }
     }
    }
   }
   const rig=b.sourceMotion.squidRig,raw=rig.rawLodGeometry.body;
   const shared=b.octopusAsset?.body??raw;
   let rawDisposed=false;shared.addEventListener('dispose',()=>{rawDisposed=true;});
   rig.dispose();
   assert.equal(b.squid.body.geometry,shared,'returns the current LOD to its original Mesh');
   assert(!rawDisposed,'the geometry is owned by the shared stock/asset cache');
   f.reset();
  }
  assert(changed>100);for(const key of ['Sqd_Walk','Sqd_Wait','Sqd_Jump','Sqd_Jump_Ed','Sqd_ToSquid','Sqd_ToHuman'])assert(seen.has(key),key);
  assert(compared > 1000 && geometry > 2000 && pupil === compared);
});

test('native blink still scales the Octopus pupils after turning source animation off', async () => {
 const f=await sourceLoadedActorFixture({random:()=>.4}),{THREE:T}=f;
 const b=new f.Character({style:{species:'octoling',hair:4},isLocal:true});
 try{
  await b._sourceMotionLoader;await b.sourceMotion.ready;
  assert.equal(b.sourceMotion.status,'ready');
  const rig=b.sourceMotion.squidRig;
  // Retarget bounds put the lowest outer vertices exactly on the left/right
  // arm chains; adjacent interior lanes deliberately crossfade.
  const small=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,0,1,0],3));
  const geo=rig.skinGeometry(small,'body');
  for(const [vertex,side] of [[0,'R'],[1,'L']]){
   const used=[];
   for(let j=0;j<4;j++)if(geo.attributes.skinWeight.getComponent(vertex,j)>1e-7){
    used.push(rig.bank.bones[geo.attributes.skinIndex.getComponent(vertex,j)].name);
   }
   assert.deepEqual(used,['Sqd_arm3_'+side]);
  }
  const draw=(mesh,vertex)=>{
   const p=new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position,vertex);
   if(mesh.isSkinnedMesh)mesh.applyBoneTransform(vertex,p);
   return mesh.localToWorld(p);
  };
  const measure=mesh=>{
   const p=mesh.geometry.attributes.position;
   let lo=0,hi=0;
   for(let i=1;i<p.count;i++){if(p.getY(i)<p.getY(lo))lo=i;if(p.getY(i)>p.getY(hi))hi=i;}
   // Compare distance between world-space transforms of the local Y extent.
   // A legacy SkinnedMesh failed here: attached skin canceled mesh Y scale.
   const inv=mesh.quaternion.clone().invert();
   return Math.abs(draw(mesh,hi).sub(draw(mesh,lo)).applyQuaternion(b.squid.pivot.getWorldQuaternion(new T.Quaternion()).invert()).applyQuaternion(inv).y);
  };
  for(const lod of ['hero','game','far']){
   b.setLod(lod);
   b.sourceMotion.setEnabled(true);rig.matrices[rig.index.Sqd_eye_L].makeTranslation(.015,0,.005);rig.deformEyes();
   const pupil=b.squid.dark.geometry.attributes.position;
   const base=rig.pupilData?.base;
   if(base){
    const i=Array.from({length:pupil.count},(_,i)=>i).find(i=>base[3*i]>0);
    assert(Math.abs(pupil.getX(i)-base[3*i]-.015)<1e-6,'source pupil follows the same matrix as its eye');
   }
   b.sourceMotion.setEnabled(false);
   b.form='squid';b.sqScale=1;b.grounded=true;
   const frame=k=>{
    b.blinkK=k;b._updateSquid(0,{form:'squid'});b.root.updateMatrixWorld(true);
    rig.skeleton.update();
    return [measure(b.squid.eyes),measure(b.squid.dark)];
   };
   const open=frame(0),shut=frame(1);
   assert(open.every(h=>h>.01));
   for(let i=0;i<open.length;i++)assert(Math.abs(shut[i]/open[i]-.08)<1e-6,'both eye layers shrink to 8% in '+lod);
   assert(!b.squid.dark.isSkinnedMesh);
  }
 }finally{b.dispose();f.reset();}
});
