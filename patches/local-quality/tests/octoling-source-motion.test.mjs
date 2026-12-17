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
       if(dp.count&&ep.count){const w0=new T.Vector3().fromBufferAttribute(dp,0);b.squid.dark.applyBoneTransform(0,w0);assert(w0.toArray().every(Number.isFinite));pupil++;}
       compared++;
      }
     }
    }
   }
   const raw=b.sourceMotion.squidRig.rawGeometry.body;
   b.sourceMotion.squidRig.dispose();
   assert.equal(b.squid.body.geometry,raw,'dispose restores latest LOD');
   f.reset();
  }
  assert(changed>100);for(const key of ['Sqd_Walk','Sqd_Wait','Sqd_Jump','Sqd_Jump_Ed','Sqd_ToSquid','Sqd_ToHuman'])assert(seen.has(key),key);
  assert(compared > 1000 && geometry > 2000 && pupil === compared);
});
