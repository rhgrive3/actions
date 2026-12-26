import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';
import { ALTERNATE_WEAPON_KITS } from '../runtime/alternate-weapon-kits-data.mjs';
import { cachedS3ShapeKind, bodyParams } from '../runtime/s3-projectile-shapes.mjs';
import { projectileDrawRadius, projectileVisualKind, rollerFlightEnded } from '../runtime/projectile-visuals.mjs';
import { splatlingStages } from '../../local-quality/splatling-reticle.mjs';
import { restorePacked, wallDropView } from '../runtime/match-bridge.mjs';
import { catalogGuideCharge } from '../runtime/catalog-blaster-guide.mjs';
import { catalogDualiesTurret } from '../runtime/catalog-dualies-motion.mjs';
import { applyWeaponActor, applyWeaponCanopies, applyWeaponShot, beginWeaponShots, disposeWeaponPresentation,
  finishWeaponShots, packWeaponShot, snapshotWeaponActor, snapshotWeaponCanopies, snapshotWeaponShot } from '../runtime/match-weapon-view.mjs';

class Vec {
  isVector3 = true;
  constructor(x=0,y=0,z=0){ this.set(x,y,z); }
  set(x,y,z){ Object.assign(this,{x,y,z}); return this; }
  fromArray(a){ return this.set(...a); }
  toArray(){ return [this.x,this.y,this.z]; }
  copy(a){ return this.set(a.x,a.y,a.z); }
  normalize(){ const l=Math.hypot(this.x,this.y,this.z); return l ? this.set(this.x/l,this.y/l,this.z/l) : this; }
  distanceTo(a){ return Math.hypot(this.x-a.x,this.y-a.y,this.z-a.z); }
}
const v = (...args) => new Vec(...args);
class Group {
  children=[];
  position=v();
  quaternion={setFromUnitVectors:()=>{}};
  add(node){node.parent=this;this.children.push(node);}
  removeFromParent(){if(this.parent){const a=this.parent.children;a.splice(a.indexOf(this),1);this.parent=null;}}
  traverse(f){f(this);for(const c of this.children) c.traverse(f);}
}
class Mesh extends Group {
  scale=v();
  constructor(geo,material){super();this.geometry=geo;this.material=material;}
}
class Material { dispose(){this.disposed=true;} }
const THREE={ Vector3:Vec, Group, Mesh, MeshStandardMaterial:Material, DoubleSide:2 };
const records = new Map(MAIN_WEAPON_CATALOG.records.map(r=>[r.id,r]));
const actor = (id,catalogState=null) => {
  const r = records.get(id);
  return {alive:true,weapon:{id,kind:r.legacy?r.family:'catalog',catalogRecord:r.legacy?null:r},
    intent:{fire:true},character:{},weaponRunner:{catalogState,cooldown:.42,charge:.5,streaming:false}};
};
const replay = (a,b) => applyWeaponActor(b,structuredClone(snapshotWeaponActor(a)),THREE);

test('all relevant catalogue families mirror their own display clocks without live objects',()=>{
  const states = {
    brella:{naked:.1,canopy:{open:true,launched:false,pos:v(1,2,3),dir:v(1,0,0),privateAuthority:{hp:999}}},
    roller:{swingCount:2,s3SwingMode:'vertical',s3SwingInterval:.6,pending:{remaining:.3,spawn:()=>{}}},
    brush:{swingCount:2,pending:{remaining:.15,spawn:()=>{}}},
    slosher:{pending:{remaining:.15,spawn:()=>{}}},
    splatana:{pending:{},melee:{},saberSwing:{serial:3,key:'saber-vertical',ordinal:1,stepped:true,duration:.5}},
    stringer:{bowTilt:48},
    dualies:{roll:{t:.1,dur:.2,direction:v(1,0,0),startup:.03},turret:.15,turretHeld:true},
    splatling:{streamCharge:.85},
  };
  let checked=0;
  for(const r of records.values()){
    if(r.legacy||!Object.hasOwn(states,r.family))continue;
    const a=actor(r.id,{id:r.id,...states[r.family]}), b=actor(r.id);
    a.weaponRunner.streaming=true;
    replay(a,b);
    const s=b.weaponRunner.catalogState;
    assert.equal(s.id,r.id);
    switch(r.family){
      case 'brella': assert.equal(s.canopy.open,true);assert.equal(s.canopy.pos.z,3);assert.equal(s.canopy.privateAuthority,undefined);break;
      case 'roller': assert.equal(s.s3SwingMode,'vertical');assert.equal(s.pending.remaining,.3);break;
      case 'slosher': case 'brush': assert.equal(s.pending.remaining,.15);assert.equal(s.pending.spawn,undefined);break;
      case 'splatana': assert.equal(s.saberSwing.stepped,true);assert.equal(s.saberSwing.serial,3);assert.equal(s.melee,true);break;
      case 'stringer': assert.equal(s.bowTilt,48);break;
      case 'dualies': assert.equal(s.roll.startup,.03);a.weaponRunner.catalogState.roll=null;replay(a,b);assert.equal(catalogDualiesTurret(s),false);assert.equal(catalogDualiesTurret(b.weaponRunner.catalogState),true);break;
      case 'splatling': assert.equal(catalogGuideCharge(b.weaponRunner),.85);break;
    }
    a.weaponRunner.catalogState=null;
    replay(a,b);assert.equal(b.weaponRunner.catalogState,null);
    checked++;
  }
  assert.equal(checked,32);
});

test('native roller replay preserves held attack identity, windup phase and cancellation',()=>{
  for (const vertical of [false,true]) {
    const a=actor('roller'),b=actor('roller');
    a.character.s3RollerFlick=a.weaponRunner.s3RollerAttack={vertical,elapsed:.1,windup:.4,interval:.7};
    replay(a,b);
    const draw=b.character.s3RollerFlick;
    assert.equal(draw.elapsed,.1);assert.equal(draw.vertical,vertical);
    a.weaponRunner.s3RollerAttack.elapsed=.16;replay(a,b);
    assert.equal(b.character.s3RollerFlick,draw);assert.equal(draw.elapsed,.16);
    a.character.s3RollerFlick=a.weaponRunner.s3RollerAttack=null;replay(a,b);
    assert.equal(b.character.s3RollerFlick,null);
  }
});

test('Dualies motion follows the same roll across poses and switches identity only on a new action',()=>{
  for (const id of ['dualies','s3-maneuver-short']) {
    const a=actor(id),b=actor(id),r=a.weaponRunner, br=b.weaponRunner;
    const catalog=!!a.weapon.catalogRecord;
    if(catalog) r.catalogState={id};
    const get=runner=>catalog?runner.catalogState?.roll:runner.dodge;
    const set=roll=>{if(catalog)r.catalogState.roll=roll;else r.dodge=roll;};
    const first={t:.1,dur:.3,token:2,direction:v(1,0,0)};
    set(first);
    r._dodgeDir=v(1,0,0);
    replay(a,b);
    const held=get(br),direction=held.direction;
    assert.equal(held.t,.1);
    assert.equal(held.token,2);
    assert.notEqual(held,first);
    first.t=.2;first.direction.set(0,0,-1);r._dodgeDir.copy(first.direction);
    replay(a,b);
    assert.equal(get(br),held,'hidden roll admission keys off object identity');
    assert.equal(held.direction,direction);
    assert.equal(held.t,.2);assert.equal(direction.z,-1);
    if(!catalog)assert.equal(br._dodgeDir.z,-1,'native pose reads its sampled roll direction');
    const second={t:.01,dur:.3,token:3,direction:v(1,0,0)};
    set(second);r._dodgeDir.copy(second.direction);
    replay(a,b);
    assert.notEqual(get(br),held);
    assert.equal(get(br).token,3);
    set(null);replay(a,b);assert.equal(get(br),null);
  }
});

test('catalogue Splatling reticle stages retain authoritative burst depletion and reset',()=>{
  let checked=0;
  for (const r of records.values()) {
    if (r.family !== 'splatling' || r.legacy) continue;
    const p=r.parameters, low=p.WeaponParam.MaxShootingFrame_First/60;
    const high=(p.WeaponFullChargeParam?.MaxShootingFrame_Second??p.WeaponParam.MaxShootingFrame_Second)/60;
    const a=actor(r.id,{id:r.id,streamCharge:.85,streamTime:high,streamElapsed:.75*(high-low)}),b=actor(r.id);
    const ar=a.weaponRunner, br=b.weaponRunner;
    ar.streaming=true;ar.charge=0;
    replay(a,b);
    const expected=()=>splatlingStages(ar.charge,ar,a.weapon);
    const actual=()=>splatlingStages(br.charge,br,b.weapon);
    assert.equal(expected().first,1);
    assert.ok(Math.abs(expected().second-.25)<1e-9);
    assert.deepEqual(actual(),expected(),r.id);
    ar.catalogState.streamElapsed=high;replay(a,b);
    assert.deepEqual(actual(),{first:0,second:0},r.id);
    ar.streaming=false;ar.charge=.75;replay(a,b);
    assert.deepEqual(actual(),expected(),r.id);
    checked++;
  }
  assert.equal(checked,5);
});

test('Worker Roller wall contact ends only the drawn airborne round at the displayed contact',()=>{
  for(const wid of ['roller','s3-roller-heavy']){
    const r=records.get(wid);
    const body=r?.legacy?{type:'drop',wid}:{type:'shot',wid,catalog:{r,descriptor:{key:'vertical'}}};
    const wall={frame:2,contactX:2,contactY:3,contactZ:4};
    const direct={...body,fidelityWallDrop:wall};
    assert.equal(rollerFlightEnded(body),false);
    assert.equal(rollerFlightEnded(direct),true);
    const wire=wallDropView(direct);
    assert.deepEqual(wire,{frame:2,x:2,y:3,z:4});
    assert.equal(wallDropView({...direct,s3SpecialWeapon:{id:'crab'}}),null);
    const view={...body,_workerWallDrop:wire};
    assert.equal(rollerFlightEnded(view),true);
    assert.equal(rollerFlightEnded({...view,_viewWallDrip:false}),false,'look-behind keeps pre-contact frame visible');
    assert.equal(rollerFlightEnded({...view,_viewWallDrip:true}),true);
    assert.equal(rollerFlightEnded({...view,type:'shot',wid:'shooter',catalog:null}),false,'shooter wall effects use their own view path');
  }
});

test('detached Brella canopy appears, reuses its mesh and retires on absence and close',()=>{
  const a=actor('s3-shelter-normal'),m={actors:[a]},G={scene:new Group()};
  const read=()=>({parts:{canopy:{geo:{}}}});
  const launch={s3WriteBrellaCanopyPresentation(owner,row){assert.equal(owner,a);
    row.push(1,'s3-shelter-normal',.6,1,2,3,0,0,1);return 1;}};
  const packet=snapshotWeaponCanopies(m,launch);
  assert.equal(packet.length,1);
  applyWeaponCanopies(G,m,packet,THREE,read);
  assert.equal(G.scene.children.length,1);
  const model=G.scene.children[0];assert.equal(model.position.x,1);
  packet[0][1][3]=9;
  applyWeaponCanopies(G,m,packet,THREE,read);
  assert.equal(G.scene.children[0],model);assert.equal(model.position.x,9);
  applyWeaponCanopies(G,m,undefined,THREE,read);assert.equal(G.scene.children.length,0);
  applyWeaponCanopies(G,m,packet,THREE,read);disposeWeaponPresentation(m);
  assert.equal(G.scene.children.length,0);
});

test('all 160 kit IDs preserve existing shot renderer classification and radius',()=>{
  const list=[...records.values()].map(r=>[r.id,r]).concat(ALTERNATE_WEAPON_KITS.map(k=>[k.id,records.get(k.baseId)]));
  const modes={brella:['pellet'],stringer:['arrow'],splatana:['saber-horizontal','saber-vertical'],
    slosher:['slosh'],roller:['horizontal','vertical'],brush:['brush'],dualies:['normal','turret']};
  const sys={}, groups=beginWeaponShots(sys);let checked=0, reduced=0;
  for (const [wid,r] of list) for(const key of modes[r.family]??['normal']){
    const common={type:r.legacy&&r.family==='roller'?'drop':r.legacy&&r.family==='slosher'?'slosh':'shot',wid,
      age:.1,vis:.064,size:.2,start:v(),prev:v(1,1,1),pos:v(1,1,3),vel:v(0,0,30),seed:.5};
    const p={...common};
    if(r.legacy){p.s3Weapon={kind:r.family,sourceActor:r.sourceActor};if(r.family==='roller')p.fidelityMode=key;}
    else p.catalog={r,descriptor:{key,unit:0,index:0,c:{InitRadiusForPlayer:.2},b:{DrawSizeParam:{InitRadius:.7,EndRadius:.8}}},index:0,stuck:key==='arrow',volley:{}};
    const baseline=cachedS3ShapeKind(p);
    const body={};
    restorePacked(body,structuredClone(packWeaponShot({...p,_iwVisualGroup:100,s3FireSeed:3})),THREE);
    const row=structuredClone(snapshotWeaponShot(p));
    assert.equal(body._iwVisualGroup,undefined);
    assert.equal(body.s3FireSeed,undefined);
    if(baseline!==cachedS3ShapeKind({...body}))reduced++;
    applyWeaponShot(body,row,groups);
    assert.equal(cachedS3ShapeKind(body),baseline,wid+':'+key);
    assert.equal(projectileVisualKind(body),projectileVisualKind(p),wid+':'+key);
    assert.equal(projectileDrawRadius(body),projectileDrawRadius(p),wid+':'+key);
    if(['shot','dualies','spinner','pellet','arrow'].includes(baseline))
      assert.deepEqual(bodyParams(body,baseline,30),bodyParams(p,baseline,30),wid+':'+key);
    assert.equal(body.catalog?.descriptor?.damage,undefined);
    checked++;
  }
  finishWeaponShots(groups);
  assert.equal(list.length,160);assert.equal(checked,196);assert.equal(reduced,40);
});

test('shared render volley identity stays stable and retires; special projectile metadata is not overwritten',()=>{
  const r=records.get('s3-stringer-normal'),volley={};
  const original={type:'shot',wid:r.id,seed:.1,catalog:{r,descriptor:{key:'arrow'},volley}};
  const p={wid:r.id},q={wid:r.id},system={};
  let groups=beginWeaponShots(system);
  applyWeaponShot(p,snapshotWeaponShot(original),groups);const id=p._workerVolley;
  applyWeaponShot(q,snapshotWeaponShot(original),groups);assert.equal(q._workerVolley,id);
  finishWeaponShots(groups);
  groups=beginWeaponShots(system);applyWeaponShot(p,snapshotWeaponShot(original),groups);assert.equal(p._workerVolley,id);
  finishWeaponShots(groups);
  groups=beginWeaponShots(system);finishWeaponShots(groups);assert.equal(groups.size,0);
  const sp={s3SpecialWeapon:{id:'crab'},s3Weapon:{id:'crab'}};
  assert.equal(snapshotWeaponShot(sp),undefined);
  applyWeaponShot(sp,undefined,groups);assert.equal(sp.s3Weapon.id,'crab');
});

test('actual Worker and view paths use the same projection on pose, trigger, final actor and shot',()=>{
  const read=(f)=>readFileSync(new URL('../runtime/'+f, import.meta.url),'utf8');
  const writer=read('match-simulation.mjs'), reader=read('match-view.mjs'), owner=read('match-owner.mjs');
  assert.equal((writer.match(/weaponView: snapshotWeaponActor\(/g)||[]).length,3);
  assert.equal((reader.match(/applyWeaponActor\(a,/g)||[]).length,3);
  assert.match(writer,/snapshotWeaponShot\(p\)/);
  assert.match(reader,/applyWeaponShot\(shot, row.weaponVisual, groups\)/);
  assert.match(writer,/snapshotWeaponCanopies\(m,G.projectiles\)/);
  assert.match(reader,/applyWeaponCanopies\(G,m,d.weaponCanopyFlights,THREE,getWeaponDef\)/);
  assert.match(owner,/disposeWeaponPresentation\(m\)/);
});
