import {readySpecialEvidence,useSpecialEvidence} from './special-control-evidence.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
async function setup(){return fixture({fullRuntime:true,productionComposition:true,realProjectiles:true});}
function equip(actor,id){actor.weapon={...actor.weapon,special:id,specialCost:100};actor.special=100;actor.alive=true;actor.remote=false;actor.intent.fire=false;actor.intent.sub=false;actor.intent.jump=false;actor._prevIntent||={};}
for(const [id,rate] of [['booyahBomb',1.1],['crabTank',1.3]])test(`Object Shredder applies target-specific ${id} armor multiplier on real Actor`,async()=>{
 const f=await setup(),defender=f.make(),attacker=f.make();equip(defender,id);attacker.team=1;attacker.pos.set(0,0,5);f.G.actors=[defender,attacker];
 attacker.s3.loadout[2].main='objectShredder';readySpecialEvidence(defender, {placeAtFixtureOrigin:true});defender._updateSpecial(1/60);
 const state=defender._s3AllSpecialState,before=state.armorHP,hp=defender.hp;
 defender.damage(100,attacker,'shooter');assert.ok(Math.abs(state.armorHP-(before-100*rate*(id==='booyahBomb'?.7:1)))<1e-9);assert.equal(defender.hp,hp);
});

import {objectShredderEquipped,objectGearRate,receiveObjectGearSnapshot,withObjectHitGear,OBJECT_SHREDDER_FLAG} from '../runtime/object-gear.mjs';
test('fixed gear identity requires shoes main and accepted owner/life; numbers and AP do not grant it',()=>{
 const a={s3:{loadout:[{main:'objectShredder'},{main:'objectShredder'},{main:'runSpeed',subs:['objectShredder']}],modifiers:{objectShredder:true,objectShredderAP:57}}};
 assert.equal(objectGearRate(a,'sprinkler'),1);a.s3.loadout[2].main='objectShredder';assert.equal(objectGearRate(a,'sprinkler'),10);assert.equal(objectGearRate(a,'unknown'),1);
 a.remote=true;a.owner='peer';a.netLife=3;assert.equal(objectShredderEquipped(a),false);
 receiveObjectGearSnapshot(a,'peer',OBJECT_SHREDDER_FLAG);assert.equal(objectShredderEquipped(a),true);
 a.netLife=4;assert.equal(objectShredderEquipped(a),false);a.netLife=3;a.owner='other';assert.equal(objectShredderEquipped(a),false);
 assert.equal(withObjectHitGear(a,10,()=>objectGearRate(a,'sprinkler')),1);
 assert.equal(withObjectHitGear(a,true,()=>objectGearRate(a,'sprinkler')),10);
 assert.throws(()=>withObjectHitGear(a,true,()=>{throw Error('test');}));assert.equal(a.s3.objectHitGear,undefined);
});
for(const id of ['booyahBomb','crabTank'])test(`${id}: no gear is identical, source attack rows and gear remain independent, rear/body is not multiplied`,async()=>{
 const f=await setup(),a=f.make(),b=f.make();equip(a,id);b.team=1;b.pos.set(0,0,5);readySpecialEvidence(a, {placeAtFixtureOrigin:true});a._updateSpecial(1/60);
 const s=a._s3AllSpecialState,start=s.armorHP;a.damage(20,b,'shooter');assert.equal(s.armorHP,start-20*(id==='booyahBomb'?.7:1));
 b.s3.loadout[2].main='objectShredder';const rate=id==='crabTank'?1.3:1.1;
 a.damage(20,b,'bomb');assert.ok(Math.abs(s.armorHP-(start-20*(id==='booyahBomb'?.7:1)-20*rate*(id==='booyahBomb'?1.5:1)))<1e-9);
 // Empty armor passes the original amount to the ordinary Actor damage chain.
 s.armorHP=0;a.specialActive.armor=false;a.hp=100;a._damageIFrames=0;
 a.damage(10,b,'shooter');assert.equal(a.hp,90);
});
function deploy(f,owner,id){owner.weapon={...owner.weapon,sub:id};const o=f.G.projectiles.throwBomb(owner);o.phase=id==='torpedo'?'chase':'deployed';o.chasedTarget=id==='torpedo';o.pos.set(0,1,0);o.prev.copy(o.pos);o.vel.set(0,0,0);o.hp=1000;return o;}
for(const [id,rate] of [['splashWall',1.5],['beakon',10],['torpedo',1.3],['inkMine',1]])test(`${id} direct object damage is target-specific, once-only and ghost-safe`,async()=>{
 const f=await setup(),a=f.make(),b=f.make();b.team=1;b.s3.loadout[2].main='objectShredder';const o=deploy(f,a,id);
 const p={owner:b,team:1,damage:10,size:.05,prev:new f.THREE.Vector3(0,1,-1),pos:new f.THREE.Vector3(0,1,1)};
 const ghost=f.G.projectiles.kitBarrierCandidate({...p,ghost:true},p.prev,p.pos);if(id==='inkMine'){assert.equal(ghost,null,'Ink Mine is not a destroyable device');assert.equal(o.hp,1000);return;}assert.ok(ghost);ghost.onHit();assert.equal(o.hp,1000);
 const hit=f.G.projectiles.kitBarrierCandidate(p,p.prev,p.pos);assert.ok(hit);hit.onHit();assert.equal(o.hp,1000-10*rate);hit.onHit();assert.equal(o.hp,1000-10*rate);
});
for(const [id,kind,rate] of [['waveBreaker','wave',1.25],['superChump','decoy',2]])test(`${id} object candidate applies fixed rate once and rejects ghosts`,async()=>{
 const f=await setup(),a=f.make(),b=f.make();equip(a,id);b.team=1;b.s3.loadout[2].main='objectShredder';f.G.actors=[a,b];readySpecialEvidence(a, {placeAtFixtureOrigin:true});useSpecialEvidence(f,a);
 const system=f.G.projectiles;
 const o=system._s3AllSpecialObjects.find(o=>o.kind===kind&&(kind!=='decoy'||o.index===0));assert.ok(o);
 const round=()=>({owner:b,team:1,damage:10,prev:o.pos.clone().add(new f.THREE.Vector3(0,0,-2)),pos:o.pos.clone().add(new f.THREE.Vector3(0,0,2))});
 if(kind==='decoy'){
  assert.equal(o.phase,'flight');
  const inFlight=round(),before=o.hp;
  for(const ghost of [false,true])assert.equal(system.kitDefenseCandidate({...inFlight,ghost},inFlight.prev,inFlight.pos),null,'airborne Chump cannot intercept either round');
  for(let frame=0;frame<110&&o.phase==='flight'&&!o.dead;frame++){f.G.time+=1/60;system.update(1/60);}
  assert.equal(o.phase,'active','the first Chump lands through the native projectile update');
  assert.equal(o.hp,before);assert.ok(!o.dead);
 }
 o.hp=1000;
 const p=round();
 const ghost=system.kitDefenseCandidate({...p,ghost:true},p.prev,p.pos);assert.equal(ghost?.object,o);assert.equal(ghost.onHit(),false);assert.equal(o.hp,1000);
 const c=system.kitDefenseCandidate(p,p.prev,p.pos);assert.equal(c?.object,o);c.onHit();assert.equal(o.hp,1000-10*rate);c.onHit();assert.equal(o.hp,1000-10*rate);
});

test('real NetMatch preserves shoes identity through JSON hit, rejects foreign sender, and deduplicates armor damage',async()=>{
 const f=await setup(),rf=await setup(),a=f.make(),ghost=f.make(),proxy=rf.make(),v=rf.make();
 for(const pair of [[a,ghost],[proxy,v]]){pair[0].team=1;pair[0].nid=2;pair[0].owner='attacker';pair[1].nid=1;pair[1].owner='victim';pair[0].netLife=pair[1].netLife=0;pair[0].pos.set(0,0,0);pair[1].pos.set(2,0,0);pair[0].aimDir.set(0,0,1);}
 a.s3.loadout[2].main='objectShredder';
 let packet;const ticks=[];
 const bind=(world,myId,actors,tr)=>{
  const session={myId,hostId:'attacker',isHost:myId==='attacker',tr,_members:new Map([['attacker',{}],['victim',{}]])};
  const nm=new world.NetMatch(session,{id:'object-gear',map:'reef'}),match={actors,state:'playing',playing:()=>true,time:180};
  nm.bind(match);session.match=nm;world.G.match=match;world.G.netm=nm;world.G.actors=actors;return nm;
 };
 const sender=bind(f,'attacker',[a,ghost],{sendTo:(_id,d)=>{if(d.k==='hit')packet=JSON.parse(JSON.stringify(d));return true;},broadcast:d=>{if(d.k==='t')ticks.push(JSON.parse(JSON.stringify(d)));return true;}});
 const receiver=bind(rf,'victim',[proxy,v],{sendTo(){return true;},broadcast(){return true;}});
 try{
  // Actual installed projectile emission, then native ordered owner admission.
  // Raw payload/gear test, not a collision or WeaponRunner input test.
  f.G.projectiles.fireShooter(a,a.weapon,0);
  assert.equal(sender._sendTick(),true);
  const tick=ticks.at(-1),birth=tick.e?.find(e=>e[1]==='ev'&&e[2]==='weapon:fire');assert.ok(birth);
  receiver.onMessage('attacker',tick);
  assert.ok(receiver.peers.get('attacker')?.events.some(e=>e[1]==='ev'&&e[2]==='weapon:fire'&&e._netSeq===birth.at(-1)),'native receiver admitted shot');
  sender.sendHit(a,ghost,30,'shooter');assert.equal(packet.os,true);
  equip(v,'booyahBomb');readySpecialEvidence(v, {placeAtFixtureOrigin:true});v._updateSpecial(1/60);v.invuln=0;const before=v._s3AllSpecialState.armorHP;
  proxy.s3.loadout[2].main='runSpeed';receiver.onMessage('foreign',packet);assert.equal(v._s3AllSpecialState.armorHP,before);
  receiver.onMessage('attacker',packet);assert.ok(Math.abs(v._s3AllSpecialState.armorHP-(before-30*.7*1.1))<1e-9);assert.equal(proxy.s3.objectHitGear,undefined);
  receiver.onMessage('attacker',packet);assert.ok(Math.abs(v._s3AllSpecialState.armorHP-(before-30*.7*1.1))<1e-9);
 }finally{sender.dispose();receiver.dispose();f.G.projectiles.clear();rf.G.projectiles.clear();}
});

test('real owner snapshot bit27 is independent from RP and special ready and rejects stale/foreign rows',async()=>{
 const f=await fixture({fullRuntime:true,productionComposition:true,realProjectiles:true,extraExports:"export {objectShredderEquipped} from './patches/splatoon3/runtime/object-gear.mjs';"}),a=f.make();a.nid=1;a.owner='owner';a.s3.loadout[2].main='objectShredder';
 let packet;const sender=new f.NetMatch({myId:'owner',hostId:'owner',isHost:true,tr:{broadcast:d=>{packet=JSON.parse(JSON.stringify(d));}}},{id:'object-gear'});sender.bind({actors:[a],state:'playing',time:180});sender._sendTick();assert.ok(packet.a[0][10]&OBJECT_SHREDDER_FLAG);
 const remote=f.make();remote.owner='owner';remote.nid=1;const receiver=new f.NetMatch({myId:'viewer',hostId:'owner',isHost:false},{id:'object-gear'});receiver.bind({actors:[remote],state:'playing',time:180});
 receiver._tick('foreign',{...packet,ts:1});assert.equal(f.objectShredderEquipped(remote),false);
 receiver._tick('owner',{...packet,ts:2});assert.equal(f.objectShredderEquipped(remote),true);
 const clear=JSON.parse(JSON.stringify(packet));clear.ts=1;clear.a[0][10]&=~OBJECT_SHREDDER_FLAG;receiver._tick('owner',clear);assert.equal(f.objectShredderEquipped(remote),true);
 f.G.time+=1/60;a.s3.loadout[2].main='runSpeed';sender._sendTick();packet.ts=3;receiver._tick('owner',packet);assert.equal(f.objectShredderEquipped(remote),false);
});

// waveBreaker/superChump JSON objectHit multipliers now require the attacker's
// native round (#1975); see network-replication/tests/object-shredder-native-contact-20261102.test.mjs.

import fs from 'node:fs';
import crypto from 'node:crypto';
import {OBJECT_SHREDDER_RATES} from '../runtime/object-gear.mjs';
const reference=JSON.parse(fs.readFileSync(new URL('../reference/object-shredder-1130.json',import.meta.url)));
test('all fixed Object Shredder rates equal pinned target columns, without claiming source base-weapon damage rates',()=>{
 assert.equal(reference.receipt.version,'11.3.0');
 for(const [id,rate] of Object.entries(OBJECT_SHREDDER_RATES)){const row=reference.targets[id];assert.equal(row.RowKey,'ObjectEffect_Up');assert.equal(rate,row.DamageRate,id);}
});
test('raw damage-table content hash and extracted rows match the immutable source',{skip:!process.env.INKWAVE_OBJECT_DAMAGE_REFERENCE},()=>{
 const raw=fs.readFileSync(process.env.INKWAVE_OBJECT_DAMAGE_REFERENCE),table=JSON.parse(raw);
 assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),reference.receipt.sha256);
 assert.equal(crypto.createHash('sha1').update(`blob ${raw.length}\0`).update(raw).digest('hex'),reference.receipt.gitBlob);
 for(const row of Object.values(reference.targets))assert.deepEqual(table.CellList[`${row.RowKey}___${row.ColumnKey}`],row);
});

for(const id of ['booyahBomb','crabTank'])test(`${id}: actual native bomb explosion reaches armor with the source object multiplier`,async()=>{
 const losses=[];
 for(const wear of [false,true]){
  const f=await setup(),target=f.make(),attacker=f.make();equip(target,id);attacker.team=1;attacker.pos.set(0,0,5);attacker.weapon={...attacker.weapon,sub:'bomb'};attacker.weaponRunner.reset();
  attacker.s3.loadout[2].main=wear?'objectShredder':'runSpeed';f.G.actors=[target,attacker];f.G.physics.los=()=>true;readySpecialEvidence(target, {placeAtFixtureOrigin:true});target._updateSpecial(1/60);target.invuln=0;
  f.G.projectiles.throwBomb(attacker);const bomb=f.G.projectiles.bombs.at(-1);assert.ok(bomb);bomb.pos.set(0,.7,1);const state=target._s3AllSpecialState,before=state.armorHP;
  f.G.projectiles._explodeBomb(bomb);losses.push(before-state.armorHP);
 }
 assert.ok(losses[0]>0);assert.ok(Math.abs(losses[1]/losses[0]-(id==='crabTank'?1.3:1.1))<1e-9);
});

// splashWall/beakon/torpedo objectHit multipliers: same native-contact port as above.

for(const id of ['booyahBomb','crabTank'])for(const wear of [false,true])test(`${id} armor break follows its raw penetration rule with Object Shredder ${wear}`,async()=>{
 const f=await setup(),v=f.make(),a=f.make();equip(v,id);a.team=1;a.pos.set(0,0,5);a.s3.loadout[2].main=wear?'objectShredder':'runSpeed';readySpecialEvidence(v, {placeAtFixtureOrigin:true});v._updateSpecial(1/60);v.invuln=0;v.hp=100;
 const state=v._s3AllSpecialState;state.armorHP=50;v.specialActive.armorHP=50;
 const rate=(wear?(id==='crabTank'?1.3:1.1):1)*(id==='booyahBomb'?.7:1),rawOverflow=100-50/rate;
 const legacyBodyFactor=v.specialActive.armor===true?.25:1;
 const expectedDamage=id==='booyahBomb'?0:Math.floor(rawOverflow*legacyBodyFactor*10+1e-9)/10; // existing Crab formula / final0.1HP quantizer
 v.damage(100,a,'shooter');assert.equal(state.armorHP,0);assert.equal(v.hp,100-expectedDamage);
 if(id==='booyahBomb')for(const [raw,body]of [[120,20],[220,80]]){
  state.armorHP=300;v.specialActive.armorHP=300;v.hp=100;
  v.damage(raw,a,'shooter');
  assert.ok(Math.abs(state.armorHP-(300-raw*rate))<1e-8,'source row and Object Shredder scale only armor damage');
  assert.ok(state.armorHP>0);assert.equal(v.hp,100,'intact armor blocks body damage even above the raw threshold');
  state.armorHP=50;v.specialActive.armorHP=50;
  v.damage(raw,a,'shooter');
  assert.equal(state.armorHP,0);
  assert.equal(v.hp,100-body,'the breaking blow penetrates at raw−100, capped at 80, with or without Object Shredder');
 }
});
