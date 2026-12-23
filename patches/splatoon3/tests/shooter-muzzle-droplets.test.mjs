import {visibleBlobCount} from './visible-projectile-blobs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
import {isOrdinaryShooter,muzzleDropletFamily,SHOOTER_MUZZLE_COSMETICS as C} from '../runtime/shooter-muzzle-droplets.mjs';
async function setup(){
 const f=await fixture({productionComposition:true,fullRuntime:true,realProjectiles:true});
 f.G.camera={position:new f.THREE.Vector3(0,2,-4)};
 f.G.physics.segment=(_a,_b,h)=>{h.hit=false;return h;};
 return f;
}
const gameplay=p=>JSON.stringify([p.wid,p.type,p.pos.toArray(),p.vel.toArray(),p.start.toArray(),p.age,p.delay,p.seed,p.size,p.damage,p.grav,p.drag,p.life]);
test('only ordinary Shooter families and their catalogue kits receive muzzle beads',()=>{
 assert(isOrdinaryShooter({type:'shot',wid:'shooter'}));assert(isOrdinaryShooter({type:'shot',catalog:{r:{family:'shooter'}}}));
 for(const family of ['splatling','dualies','brella','slosher'])assert(!isOrdinaryShooter({type:'shot',catalog:{r:{family}}}));
 assert(!isOrdinaryShooter({type:'shot',wid:'shooter',s3SpecialWeapon:true}));
});
test('muzzle family lookup covers legacy and 11.3.0 weapons but excludes paint, other families and specials',()=>{
 for(const family of ['shooter','splatling','dualies']){
  assert.equal(muzzleDropletFamily({type:'shot',catalog:{r:{family}}}),family);
  assert.equal(muzzleDropletFamily({type:'shot',s3Weapon:{kind:family}}),family);
  assert.equal(muzzleDropletFamily({type:'shot',wid:family}),family);
 }
 for(const family of ['charger','blaster','slosher','stringer','brella','roller','brush','splatana'])
  assert.equal(muzzleDropletFamily({type:'shot',catalog:{r:{family}}}),null);
 assert.equal(muzzleDropletFamily({type:'shot',wid:'splatling',s3SpecialWeapon:true}),null);
 assert.equal(muzzleDropletFamily({type:'drop',wid:'dualies'}),null);
 assert.equal(muzzleDropletFamily({type:'shot',catalog:{r:{family:'brella'}},wid:'dualies'}),null);
});

test('live legacy Splatling firing receives three additional cosmetic droplets beside its rod',async()=>{
 const f=await setup(),sys=f.G.projectiles,a=f.make('splatling');a.isLocal=true;
 f.G.fx={muzzle(){},_spawnDrop(){}};sys.fireSplatling(a,a.weapon,0);
 assert.equal(sys.list.length,1);const p=sys.list[0],original=gameplay(p);
 p.age=1/60;f.G.time=1/60;sys._draw();
 assert.equal(sys.shooterMuzzleDroplets.drawn,C.drops);
 assert.equal(sys.shooterMuzzleDroplets.pool[0].family,'splatling');
 assert.ok(visibleBlobCount(sys)>=C.drops);assert.equal(sys.s3ShapeCounts.body,1,'the round itself is an S3 rod');
 assert.equal(gameplay(p),JSON.stringify(JSON.parse(original).map((v,i)=>i===5?1/60:v)));
});

test('live 11.3.0 catalogue Splatling inherits the same pure muzzle beads',async()=>{
 const f=await setup(),sys=f.G.projectiles,id='s3-spinner-quick',a=f.make(id);a.isLocal=true;a.form='kid';a.ink=100;
 a.intent.fire=true;f.tick(a,75);a.intent.fire=false;f.tick(a,2);
 const round=sys.list.find(p=>p.owner===a&&p.catalog?.r?.id===id);assert.ok(round);
 round.age=1/60;f.G.time+=1/60;sys._draw();
 assert.ok(sys.shooterMuzzleDroplets.drawn>=C.drops);assert.equal(sys.shooterMuzzleDroplets.pool[0].family,'splatling');
});

test('Shooters and Dualies leave no loose muzzle ink: no beads and no fx.muzzle drops, glow and puff kept',async()=>{
 const f=await setup(),sys=f.G.projectiles,kinds=[];f.G.fx={muzzle(_m,_d,_c,kind){kinds.push(kind);},_spawnDrop(){assert.fail('no specks');}};
 for(const id of ['shooter','s3-shooter-first','dualies','s3-maneuver-short']){
  sys.clear();f.G.actors.length=0;kinds.length=0;
  const a=f.make(id);a.isLocal=true;a.form='kid';a.ink=100;a.intent.fire=true;f.tick(a,3);a.intent.fire=false;f.tick(a,2);
  const p=sys.list.find(x=>x.owner===a);assert.ok(p,id);p.age=1/60;f.G.time+=1/60;sys._draw();
  assert.ok(kinds.length>0&&kinds.every(k=>k==='shooter-rod'),id+' '+kinds);
  assert.equal(sys.shooterMuzzleDroplets.emitted,0);
 }
 sys.ghostFire(Object.assign(f.make('shooter'),{_nearCamera:()=>true}),{weapon:'shooter'});
 assert.equal(kinds.at(-1),'shooter-rod','remote shooter');kinds.length=0;
 sys.ghostFire(Object.assign(f.make('dualies'),{_nearCamera:()=>true}),{weapon:'dualies'});
 assert.deepEqual(kinds,['shooter-rod'],'remote dualies');
});
test('real composed Splatling appends one bounded burst per birth without RNG/gameplay/paint writes',async()=>{
 const f=await setup(),a=f.make('splatling'),sys=f.G.projectiles;a.isLocal=true;
 f.G.fx={muzzle(){},_spawnDrop(){}};sys.fireSplatling(a,a.weapon,0);const p=sys.list[0];
 const before=gameplay(p),pool=sys.shooterMuzzleDroplets.pool,blob=sys.blobs,geo=blob.geometry,mat=blob.material;
 let rng=0,paints=0;f.setRandom(()=>{rng++;return .37;});f.G.paint.splat=()=>paints++;
 p.age=1/60;f.G.time=1/60;const row=gameplay(p);sys._draw();assert.equal(sys.shooterMuzzleDroplets.drawn,C.drops);assert.equal(sys.shooterMuzzleDroplets.count,1);
 for(let i=0;i<5;i++)sys._draw();assert.equal(sys.shooterMuzzleDroplets.emitted,C.drops);assert.equal(gameplay(p),row);assert.equal(rng,0);assert.equal(paints,0);
 assert.equal(sys.blobs,blob);assert.equal(blob.geometry,geo);assert.equal(blob.material,mat);assert.equal(sys.shooterMuzzleDroplets.pool,pool);
 assert.notEqual(before,row,'only the test explicitly advanced age');
});
test('cessation expires, switching retires, clear/reuse resets a pooled birth',async()=>{
 const f=await setup(),sys=f.G.projectiles,a=f.make('splatling');f.G.fx={muzzle(){},_spawnDrop(){}};a.isLocal=true;
 sys.fireSplatling(a,a.weapon,0);const p=sys.list[0];p.age=1/60;f.G.time=1/60;sys._draw();assert(sys.shooterMuzzleDroplets.drawn>0);
 const origin=sys.shooterMuzzleDroplets.pool[0].pos.clone();a.pos.x+=2;a.aimDir.set(1,0,0);sys._draw();assert(origin.equals(sys.shooterMuzzleDroplets.pool[0].pos));
 a.setWeapon('dualies');sys._draw();assert.equal(sys.shooterMuzzleDroplets.drawn,0);
 sys.clear();assert(sys.shooterMuzzleDroplets.pool.every(b=>b.owner===null));
 a.setWeapon('splatling');sys.fireSplatling(a,a.weapon,0);const reused=sys.list[0];assert.equal(reused._iwShooterMuzzleSeen,false);reused.age=1/60;f.G.time+=1/60;sys._draw();assert.equal(sys.shooterMuzzleDroplets.drawn,C.drops);
 f.G.time+=C.life+1/60;sys._draw();assert.equal(sys.shooterMuzzleDroplets.count,0);assert.equal(sys.shooterMuzzleDroplets.drawn,0);
});
test('stress stays within fixed 32 bursts/96 drops and writes no new GPU resources',async()=>{
 const f=await setup(),sys=f.G.projectiles,a=f.make('splatling');a.isLocal=true;f.G.fx={muzzle(){},_spawnDrop(){}};
 for(let i=0;i<100;i++){sys.fireSplatling(a,a.weapon,0);sys.list.at(-1).age=1/60;}
 f.G.time=1/60;sys._draw();assert.equal(sys.shooterMuzzleDroplets.count,C.bursts);assert.equal(sys.shooterMuzzleDroplets.drawn,C.bursts*C.drops);assert.equal(sys.shooterMuzzleDroplets.pool.length,C.bursts);
 sys.disposeVisuals();assert(sys.shooterMuzzleDroplets.pool.every(b=>b.owner===null));
});
