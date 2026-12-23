import {blobAtPosition} from './visible-projectile-blobs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
import {isSplatlingCosmeticProjectile} from '../runtime/splatling-cosmetics.mjs';
test('Splatling family ownership does not claim Shooter, Dualies, Slosher, special or delayed non-shot objects',()=>{
 assert(isSplatlingCosmeticProjectile({type:'shot',wid:'splatling'}));assert(isSplatlingCosmeticProjectile({type:'shot',catalog:{r:{family:'splatling'}}}));
 for(const family of ['shooter','dualies','slosher','roller'])assert(!isSplatlingCosmeticProjectile({type:'shot',catalog:{r:{family}}}));
 assert(!isSplatlingCosmeticProjectile({type:'shot',wid:'splatling',s3SpecialWeapon:true}));assert(!isSplatlingCosmeticProjectile({type:'drop',wid:'splatling'}));
});
test('native standing/jumping Splatling is one S3 rod: no volume, history or teardrop body, no state change',async()=>{
 const f=await fixture({productionComposition:true,fullRuntime:true,realProjectiles:true,
  extraExports:"export {installMainWeaponCatalogRuntime} from './patches/splatoon3/runtime/main-weapon-catalog.mjs';"});
 f.installMainWeaponCatalogRuntime(f.installedRuntime,f.profile);f.G.physics.segment=(_a,_b,h)=>{h.hit=false;return h;};
 const sys=f.G.projectiles,a=f.make('splatling');a.intent.fire=true;f.tick(a,70);a.intent.fire=false;
 for(let i=0;i<10&&!sys.list.length;i++)f.tick(a);
 assert(sys.list.length);const p=sys.list[0];p.delay=0;p.age=.05;p.pos.copy(p.start).addScaledVector(p.vel,.05);
 let calls=0;f.G.fx={inkVolumes:{isInkVolumes:true,assets:new Map([['shooter',{}]]),begin(){},end(){},submitComposite(){calls++;return true;}}};
 const live=()=>sys.list.filter(x=>!(x.delay>0)).length;
 const snapshot=()=>JSON.stringify([p.age,p.seed,p.size,p.damage,p.vel.toArray(),p.pos.toArray(),p.life,p.grav,p.drag,a.ink]);
 const before=snapshot();sys._draw();sys.syncVisuals(1);assert.equal(calls,0);assert.equal(p._iwVisualHistory??null,null);
 assert.equal(sys.s3ShapeCounts.body,live());assert.equal(blobAtPosition(sys,p.pos,1e-5),null,'no second body at the round');
 assert.equal(sys._s3Shapes.sheets.bursts.length,0,'no firing sheet');
 const rod=()=>Array.from(sys._s3Shapes.body.instanceMatrix.array.slice(0,16));
 const row=rod();a.grounded=false;f.G.camera={position:new f.THREE.Vector3(0,30,0)};sys._draw();
 assert.deepEqual(rod(),row,'neither jumping nor the camera changes its size');assert.equal(snapshot(),before);
 const body=sys._s3Shapes.body;for(let i=0;i<10;i++)sys._draw();assert.equal(sys._s3Shapes.body,body);
 sys.clear();assert.equal(body.count,0);
});
