import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fixture } from './source-fixture.mjs';
import { ALTERNATE_WEAPON_KITS } from '../runtime/alternate-weapon-kits-data.mjs';

const muzzle = new Map(Object.entries({
  dualies: [0,.068,.184], 's3-maneuver-short': [0,.066,.130],
  's3-maneuver-gallon': [0,.070,.162], 's3-maneuver-dual': [0,.068,.242],
  's3-maneuver-stepper': [0,.065,.147], 's3-maneuver-long': [0,.070,.274],
}));
const kits = ALTERNATE_WEAPON_KITS.filter(k => muzzle.has(k.baseId));
const rows = [...[...muzzle.keys()].map(id=>({id,base:id})), ...kits.map(k=>({id:k.id,base:k.baseId,row:k.main})),
  { id:'Maneuver_Normal_O',base:'dualies',row:'Maneuver_Normal_O' }];
let promise;
const runtime=()=>promise??=fixture({fullRuntime:true,includeCharacter:true,productionComposition:true,
  extraExports:`export {getWeaponDef} from './inkwave-public/src/game/character-weapons.js';
export * as registry from './patches/splatoon3/runtime/weapon-models/registry.mjs';
export * as appearance from './patches/splatoon3/runtime/weapon-appearance.mjs';`});
const arrayBytes=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength);
const geomHash=g=>{
  const hash=crypto.createHash('sha256');
  for(const key of Object.keys(g.attributes).sort())hash.update(key).update(arrayBytes(g.attributes[key].array));
  return hash.update(arrayBytes(g.index.array)).digest('hex');
};
function verifyMesh(d,id){
  let tris=0;
  for(const [name,g] of [['body',d.body],['ink',d.ink],['trigger',d.parts.trigger.geo]]){
    assert.ok(g.index?.count,id+' '+name+' uses indexed geometry');
    for(const channel of ['position','normal','color','aMat']){
      const a=g.attributes[channel];assert.ok(a,id+' '+name+' '+channel);assert.ok(a.array.every(Number.isFinite),id+' finite '+channel);
    }
    assert.ok(g.index.array.every(x=>x<g.attributes.position.count),id+' valid indices');
    tris += name==='trigger'?0:g.index.count/3; // full rest body already includes the trigger
  }
  assert(tris<=16000,`${id}: ${tris} triangles within native budget`);
  for(const name of ['slide','slideInk','led','trigger'])assert(d.parts[name],id+' retained '+name);
  return tris;
}

test('all six base definitions, nine alternate kits and Order appearance resolve to distinct valid real models',async()=>{
  const f=await runtime();assert.equal(kits.length,9);
  const hashes=new Set();
  for(const {id,base,row} of rows){
    const d=f.getWeaponDef(id),baseD=f.getWeaponDef(base);
    assert.equal(d.modelId,base); assert.equal(d.dual,true);
    assert.equal(d.kind,'dualies');
    assert.equal(f.getWeaponDef(id),d,id+' definition cached');
    if(row){
      assert.equal(d.modelVariantId,row);assert.equal(f.getWeaponDef(row),d,id+' official row resolves to its own kit');
      if(id!==row)assert.equal(f.registry.weaponDefaultAppearance(id),row);
    }
    const expected=muzzle.get(base).map(x=>x*1.3);
    assert(d.muzzle.toArray().every((x,i)=>Math.abs(x-expected[i])<1e-8),id+' unchanged shot socket');
    for(const k of ['inHand','inHandL']){
      assert(d[k].pos.distanceTo(baseD[k].pos)<1e-8,id+' '+k+' position');
      assert(d[k].quat.angleTo(baseD[k].quat)<1e-7,id+' '+k+' rotation');
    }
    const triangles=verifyMesh(d,id);
    const signature=geomHash(d.body)+geomHash(d.ink);
    assert(!hashes.has(signature),id+' must not fall back to another look');
    hashes.add(signature);
    const left=f.getWeaponDef(id,true);
    if(f.registry.weaponHasDistinctLeft(id)){
      assert.notEqual(left,d); assert.equal(f.getWeaponDef(id,true),left);
      assert.equal(left.modelVariantId,d.modelVariantId);
      assert(left.muzzle.distanceTo(d.muzzle)<1e-8,id+' left keeps shot socket');
      assert(left.inHandL.pos.distanceTo(d.inHandL.pos)<1e-8,id+' left keeps attach point');
      assert.notEqual(geomHash(left.body),geomHash(d.body),id+' left uses distinct mesh');
      verifyMesh(left,id+' left');
    }else assert.equal(left,d,id+' symmetric definition is shared');
    console.log(JSON.stringify({id,base,row,triangles,left:left!==d}));
  }
  assert.equal(hashes.size,16);
  assert(!kits.some(k=>k.main==='Maneuver_Normal_O'),'Order look is cosmetic, not a new kit');
  assert(!f.registry.registeredWeaponVariants().includes('Maneuver_Normal_O'));
  assert.deepEqual([...f.registry.registeredWeaponCosmetics('dualies')],['Maneuver_Normal_O']);
  assert(f.appearance.weaponAppearanceOptions('dualies','ja').some(o=>o.id==='Maneuver_Normal_O'&&o.name==='オーダーマニューバー レプリカ'));
  assert(!f.appearance.weaponAppearanceOptions('shooter','ja').some(o=>o.id==='Maneuver_Normal_O'));
  assert.equal(f.appearance.setWeaponAppearance('dualies','Maneuver_Normal_O'), 'Maneuver_Normal_O');
  assert.equal(f.appearance.selectedWeaponAppearance('dualies'), 'Maneuver_Normal_O');
  f.appearance.setWeaponAppearance('dualies','');
});

test('production Character uses the correct cached visual in both hands, without changing the shot socket',async()=>{
  const f=await runtime();
  for(const id of ['s3-maneuver-dual',...kits.filter(k=>k.baseId==='s3-maneuver-dual').map(k=>k.id),'dualies']){
    const ch=new f.Character({color:new f.THREE.Color('#a3e437'),weapon:'dualies',name:'dual visual proof'});
    try{
      const pair=ch._getWeapon(id);
      assert.equal(pair.def,f.getWeaponDef(id));
      assert.equal(pair.left.def,f.getWeaponDef(id,true));
      assert(pair.left.muzzle.position.distanceTo(pair.muzzle.position)<1e-8);
    }finally{ch.dispose();}
  }
});
