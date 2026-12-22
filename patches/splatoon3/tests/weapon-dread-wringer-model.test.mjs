import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

test('production Dread Wringer finishes keep the three distinct fixed palettes and native anchors', async () => {
  const f=await fixture({fullRuntime:true,includeCharacter:true,productionComposition:true,extraExports:`
export {getWeaponDef} from './inkwave-public/src/game/character-weapons.js';`});
  const base=f.getWeaponDef('s3-slosher-double');
  const d=f.getWeaponDef('Slosher_Double_01');
  const hornz=f.getWeaponDef('Slosher_Double_02');
  const fixed=(mesh,hex)=>{
    const {position,color}=mesh.attributes,c=new f.THREE.Color(hex),vertices=[];
    for(let i=0;i<color.count;i++){
      if(Math.abs(c.r-color.getX(i))<1e-5 && Math.abs(c.g-color.getY(i))<1e-5 && Math.abs(c.b-color.getZ(i))<1e-5){
        vertices.push([position.getX(i),position.getY(i),position.getZ(i)]);
      }
    }
    return vertices;
  };
  for(const [model,id] of [[base,'s3-slosher-double'],[d,'Slosher_Double_01'],[hornz,'Slosher_Double_02']]){
    assert.equal(model,f.getWeaponDef(id));
    assert.ok(model.body.index.count/3<16000);
    assert.ok(model.body.attributes.position.array.every(Number.isFinite));
    assert.deepEqual(model.ink.index.array,base.ink.index.array);
    assert.deepEqual(model.ink.attributes.position.array,base.ink.attributes.position.array);
    assert.ok(model.muzzle.distanceTo(base.muzzle)<1e-8);
    assert.ok(model.inHand.pos.distanceTo(base.inHand.pos)<1e-8);
    assert.ok(model.inHand.quat.angleTo(base.inHand.quat)<1e-7);
    assert.deepEqual(model.s3CarryGrip,base.s3CarryGrip);
    assert.deepEqual(model.parts.surface.pivot,base.parts.surface.pivot);
  }
  assert.ok(fixed(base.body,'#e5d21c').length>50,'base yellow fixed upper mouth');
  assert.ok(fixed(d.body,'#e5d21c').length>50,'D preserves gold upper mouth');
  assert.ok(fixed(d.body,'#77604b').length>10,'D fixed bronze press arms');
  const upper=fixed(hornz.body,'#a5a39a'), lower=fixed(hornz.body,'#d34983');
  assert.ok(upper.length>50 && lower.length>10,'Hornz has gray scoop and separate pink low tray');
  assert.ok(Math.max(...lower.map(v=>v[1]))<Math.min(...upper.map(v=>v[1])));
  assert.equal(fixed(hornz.body,'#e5d21c').length,0);
});
