import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
const extraExports=`
export { installSpecialModels } from './patches/splatoon3/runtime/special-presentation.mjs';
export { tentaMissilesLockRowsForVfx,superChumpLandingPreview,installAllSpecials } from './patches/splatoon3/runtime/all-specials.mjs';
export { bigBubblerDomes } from './patches/splatoon3/runtime/kit-big-bubbler.mjs';
export { snapshotWorkerWorldModels,presentWorkerWorldModels,clearWorkerWorldModels } from './patches/splatoon3/runtime/match-world-models.mjs';
export { present } from './patches/splatoon3/runtime/match-view.mjs';
`;
const dt=1/60;
async function make() {
 const f=await fixture({fullRuntime:true,productionComposition:true,realProjectiles:true,extraExports});
 const {G,THREE:T}=f;
 const a=f.make(),b=f.make();a.team=0;a.isLocal=true;a.nid=10;b.team=1;b.nid=11;b.pos.set(0,0,15);
 const m=G.match={mode:'turf',state:'playing',playing:()=>true,canRespawn:()=>false,actors:[a,b],local:a,time:180};
 G.actors=m.actors;G.scene=new T.Scene();G.rig={};G.game={settings:{},match:m,s3Clock:{}};G.input={};
 Object.assign(G.paint,{grid:new Uint8Array(1),counts:[0,0],version:0,clock:1,useFixedPaintClock(){}});
 G.projectiles._draw=()=>{};G.projectiles._syncChargingSights=()=>{};
 G.physics.segment=(from,to,h)=>{h.hit=from.y>=0&&to.y<0;if(h.hit){h.point.copy(from).lerp(to,from.y/(from.y-to.y));h.normal.set(0,1,0);}return h;};
 a._resolve=()=>{};a.aimDir.set(0,0,1);a.aimPoint.set(0,1,23);
 for (const {character:ch} of m.actors){ch.root=new T.Object3D();ch.visible=true;ch.setVisible=x=>{ch.visible=x;};ch.update=()=>{};}
 return {f,G,a,b,m};
}
function equip(w,id){
 Object.assign(w.a,{weapon:{...w.a.weapon,special:id,specialCost:100},special:100,alive:true,remote:false});w.a._startSpecial();
 assert.equal(w.a.specialActive.id,id);
}
function world(w,ticks=1,actor=w.a){for(let i=0;i<ticks;i++){w.G.time+=dt;if(actor.specialActive)actor._updateSpecial(dt);w.G.projectiles.update(dt);}}

test('Worker places wave, beacon and Point Sensor once, preserves the visible model, and retires independently of gameplay',async()=>{
const authority=await make(), page=await make(),{f,G,a}=authority;
const seen=()=>page.G.scene.children.map(o=>({id:o.id,tag:o.userData.s3SpecialObject??o.userData.s3SubId??o.userData.s3SubModel?.id??o.userData.specialKind,pos:o.position.toArray()}));
let packCount=0;
const send=()=>{
 const rows=f.snapshotWorkerWorldModels(authority.m,G.projectiles);
 page.G.time=G.time;
 const packet={time:G.time,remaining:100,state:'playing',targets:[],cells:[],counts:[0,0],atlas:new Float64Array(),shots:[],bombs:[],actors:[],events:[],count:0,worldModels:structuredClone(rows)};
 page.f.present(page.G,page.m,packet,false);
 packCount++;
 return {rows,seen:seen()};
};
equip(authority,'waveBreaker');a.intent.sub=true;world(authority,1);a.intent.sub=false;world(authority,16);
assert(G.projectiles._s3AllSpecialObjects?.length>0);
const preWave=send();
assert(preWave.seen.some(r=>r.tag==='wave'),JSON.stringify(preWave));
world(authority,45);
const postWave=send();assert.equal(postWave.seen.find(r=>r.tag==='wave').id,preWave.seen.find(r=>r.tag==='wave').id);
world(authority,92);send();
const ring=page.G.scene.children.find(o=>o.userData.s3SpecialObject==='waveFront');
const front=G.projectiles._s3AllSpecialObjects.find(o=>o.kind==='waveFront');
assert.ok(ring && front);assert.equal(ring.scale.x,front.currentRadius);
a.weapon={...a.weapon,sub:'beakon'};a.grounded=true;const sub=G.projectiles.throwBomb(a);assert(sub);
const beakon=send();assert(beakon.seen.some(r=>r.tag==='beakon'),JSON.stringify(beakon));
a.weapon={...a.weapon,sub:'pointSensor'};const sensor=G.projectiles.throwBomb(a);assert(sensor);
assert.equal(sensor.activeAt,null);const sensorLaunch=send();
assert(sensorLaunch.seen.some(r=>r.tag==='pointSensor'),JSON.stringify(sensorLaunch));
world(authority,55);const sensorMoved=send();
assert.equal(sensorMoved.seen.find(r=>r.tag==='pointSensor')?.id,sensorLaunch.seen.find(r=>r.tag==='pointSensor')?.id);
assert.equal(page.G.projectiles._s3SupportSensors?.length??0,0);assert.equal(page.G.projectiles._s3AllSpecialObjects?.length??0,0);assert.equal(page.G.projectiles._s3SubObjects?.length??0,0);
const sceneBefore=page.G.scene, old=page.m, current={...old};
page.G.match=current;
page.f.presentWorkerWorldModels(page.G,current,structuredClone(sensorMoved.rows),page.f.THREE);
const currentWave=seen().findLast(r=>r.tag==='wave').id;
assert.notEqual(currentWave,sensorMoved.seen.find(r=>r.tag==='wave').id);
page.f.clearWorkerWorldModels(page.G,old);
assert.equal(seen().filter(r=>r.tag==='wave').length,1);
assert.equal(seen().find(r=>r.tag==='wave').id,currentWave);
send(); // Old/replaced Match cannot resurrect models, even on the same Projectiles.
assert.equal(seen().find(r=>r.tag==='wave').id,currentWave);
page.G.scene=new page.f.THREE.Scene();
page.f.presentWorkerWorldModels(page.G,current,structuredClone(sensorMoved.rows),page.f.THREE);
assert.equal(sceneBefore.children.length,0);
const vacant=send();assert.equal(vacant.seen.length,0);
assert.equal(packCount,8);
});


test('Big Bubbler growth and Tacticooler throw/stand follow native stage records without touching page authority',async()=>{
 const native=await make(),page=await make(),a=native.a,p=native.G.projectiles;
 a.grounded=true;
 Object.assign(a,{weapon:{...a.weapon,special:'bubbler',specialCost:100},special:100,alive:true,remote:false});
 a._startSpecial();assert.equal(a.stats.specials,1);
 const dome=native.f.bigBubblerDomes()[0];
 assert.ok(dome && !dome.dead);
 const replay=()=>{
  page.G.time=native.G.time;
  const rows=native.f.snapshotWorkerWorldModels(native.m,p);
  page.f.presentWorkerWorldModels(page.G,page.m,structuredClone(rows),page.f.THREE);
 };
 replay();
 const model=page.G.scene.children.find(o=>o.userData.specialKind==='bubbler');
 assert.ok(model);
 assert.equal(model.userData.shell.scale.x,dome.radius);
 world(native,12);replay();
 assert.equal(page.G.scene.children.find(o=>o.userData.specialKind==='bubbler'),model);
 assert.equal(model.userData.shell.scale.x,dome.radius);
 assert.equal(model.userData.emitter.position.y,dome.emitterY);
 assert.equal(page.f.bigBubblerDomes().length,0,'native hit/collider registry must stay empty');
 world(native,70);
 if(a.specialActive)assert.fail('bubbler did not leave actor startup');
 const support=native.b;support.grounded=true;support.aimDir.set(0,0,1);support.aimPoint.set(0,1,25);
 equip({...native,a:support},'tacticooler');
 support.intent.sub=true;world(native,1,support);support.intent.sub=false;world(native,20,support);
 if(!p._s3SupportCoolerThrows?.length && !p._s3SupportCoolers?.length){
   support.intent.fire=true;world(native,1,support);support.intent.fire=false;world(native,20,support);
 }
 assert.ok(p._s3SupportCoolerThrows?.length || p._s3SupportCoolers?.length,'native Tacticooler release is admitted');
 replay();
 const cooler=page.G.scene.children.find(o=>o.userData.specialKind==='tacticooler');
 assert.ok(cooler);
 if (p._s3SupportCoolerThrows?.length) assert.equal(cooler.scale.x,.35);
 world(native,100,support);replay();
 assert.ok(p._s3SupportCoolers?.length);
 const stand=page.G.scene.children.find(o=>o.userData.specialKind==='tacticooler');
 assert.ok(stand);
 assert.equal(stand,cooler,'same owner/life/serial keeps model on landing');
 assert.equal(stand.scale.x,1);
 assert.equal(stand.userData.drinks.filter(x=>x.visible).length,4-Math.min(4,p._s3SupportCoolers[0].taken.size));
 assert.deepEqual(Array.from(stand.position.toArray()),Array.from(p._s3SupportCoolers[0].pos.toArray()));
 assert.equal(page.G.projectiles._s3SupportCoolers?.length??0,0,'no gameplay drink targets on page');
 page.f.clearWorkerWorldModels(page.G,page.m);
 assert.equal(page.G.scene.children.length,0);
});

test('two timed Chump volleys on all eight Turf actors coexist with actual Beakons',async()=>{
 const w=await make(),{f,G,m}=w,p=G.projectiles;
 for(let i=2;i<8;i++)f.make();
 const kit=Object.values(f.WEAPONS).find(v=>v.sourceRow==='Maneuver_Dual_01');
 assert.ok(kit?.sub==='beakon'&&kit.special==='superChump');
 for(const [i,a] of m.actors.entries()){
  a.team=Math.floor(i/4);a.nid=i+1;a.pos.set(i*3,0,0);
  a._resolve=()=>{};a.vel.set(0,0,0);a.aimDir.set(0,0,1);a.aimPoint.set(i*3,1,23);
  a.setWeapon(kit.id);
  a.grounded=true;a.alive=true;a.remote=false;
  assert.ok(p.throwBomb(a),'real Beakon producer');
  a.addTurf(1000); assert.ok(a.specialReady(),'filled gauge before first activation');
  a._startSpecial();assert.equal(a.specialActive?.id,'superChump');
 }
 const tick=(frames)=>{for(let i=0;i<frames;i++){
  G.time+=dt;
  for(const a of m.actors){a.grounded=true;if(a.specialActive)a._updateSpecial(dt);}
  p.update(dt);
 }};
 const fire=()=>{
  for(const a of m.actors)a.intent.fire=true;
  tick(1);
  for(const a of m.actors)a.intent.fire=false;
  tick(14);
 };
 tick(600);fire();assert.equal(p._s3AllSpecialObjects.length,96);
 tick(21);
 for(const a of m.actors){
   a.addTurf(1000);
   assert.ok(a.specialReady(),'normal source gauge unlocked at 635F');
   a._startSpecial();assert.equal(a.specialActive?.id,'superChump');
 }
 fire();
 assert.equal(p._s3AllSpecialObjects.length,192,'two live native volleys, not fabricated objects');
 assert.equal(p._s3SubObjects.length,8,'one persistent Beakon per roster member');
 const diag={};
 const rows=f.snapshotWorkerWorldModels(m,p,undefined,diag);
 assert.equal(rows.length,200);
 assert.deepEqual(diag,{});
 assert.equal(rows.filter(r=>r[4][0]==='beakon').length,8);
});

test('exceptional world overflow prefers hazards/devices, shares remaining capacity across the entire roster, and counts only presentable drops',async()=>{
 const {f,m,G}=await make(),{THREE:T}=f;
 while(m.actors.length<8)f.make();
 const pos=new T.Vector3(10,0,10), makeRow=(owner,more={})=>({owner,pos,...more});
 const [a,b,...c]=m.actors, idle={};
 assert.equal(f.snapshotWorkerWorldModels(m,G.projectiles,[],idle),undefined);
 assert.deepEqual(idle,{});
 const decoys=m.actors.flatMap(owner=>Array.from({length:50},(_,i)=>makeRow(owner,{kind:'decoy',phase:'flight',index:i})));
 const src={
  _s3AllSpecialObjects:[...decoys,makeRow(a,{kind:'decoy',phase:'active'}),makeRow(b,{kind:'wave'}),
    makeRow(a,{kind:'decoy',dead:true}),makeRow(b,{kind:'decoy',s3Prediction:true}),makeRow({}, {kind:'wave'})],
  _s3SubObjects:[makeRow(c[0],{subId:'splashWall',phase:'deployed',vel:pos}), makeRow(c[1],{subId:'fizzy',phase:'flight',vel:pos})],
  _s3SupportSensors:[makeRow(c[2])],_s3SupportCoolers:[makeRow(c[3])],
 };
 const domes=[makeRow(c[4],{radius:5,emitterY:4,t:.5,damageProgress:.2,presentationBurnProgress:.1})];
 const diag={},rows=f.snapshotWorkerWorldModels(m,src,domes,diag);
 assert.equal(rows.length,320);
 assert.deepEqual(diag,{worldModelRowDrops:87},'407 valid rows minus 320; dead, prediction and non-roster owner ignored');
 for(const id of ['wave','splashWall','fizzy'])assert.ok(rows.some(row=>row[4][0]===id),id);
 for(const family of [2,3,4])assert.ok(rows.some(row=>row[1]===family),'sensor, cooler and dome survive earlier overcrowding');
 assert.ok(rows.some(row=>row[4][0]==='decoy'&&row[4][1]===false),'landed decoy is an immediate threat');
 const air=rows.filter(row=>row[4][0]==='decoy'&&row[4][1]),counts=m.actors.map((_a,i)=>air.filter(r=>r[2]===i).length);
 assert.equal(air.length,313);
 assert.ok(Math.max(...counts)-Math.min(...counts)<=1,counts.join(','));
 const again={};
 assert.equal(JSON.stringify(f.snapshotWorkerWorldModels(m,src,domes,again)),JSON.stringify(rows),'stable IDs and selection on an identical ACK');
 assert.deepEqual(again,diag);
 assert.equal(src._s3AllSpecialObjects.length,405,'source and combat registry untouched');
});
