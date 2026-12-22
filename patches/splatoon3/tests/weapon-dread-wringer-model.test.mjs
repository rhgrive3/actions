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
    model.inkStatic.computeBoundingBox();
    const liquid=model.inkStatic.boundingBox,surface=model.parts.surface.pivot;
    assert.ok(Math.abs(surface.y-liquid.max.y)<.006,'liquid surface sits on its fill volume');
    assert.ok(surface.z>liquid.min.z&&surface.z<liquid.max.z,'liquid surface stays inside the tray');
    const grip=model.s3CarryGrip.L.pos, points=fixed(model.body,'#35373c');
    assert.ok(points.some(([x,y,z])=>Math.hypot(x-grip.x,y-grip.y,z-grip.z)<.023),
      'native left-hand position has a physical cross grip');
  }
  assert.ok(fixed(base.body,'#e5d21c').length>50,'base yellow fixed upper mouth');
  assert.ok(fixed(d.body,'#e5d21c').length>50,'D preserves gold upper mouth');
  assert.ok(fixed(d.body,'#77604b').length>10,'D fixed bronze press arms');
  const upper=fixed(hornz.body,'#a5a39a'), lower=fixed(hornz.body,'#d34983');
  assert.ok(upper.length>50 && lower.length>10,'Hornz has gray scoop and separate pink low tray');
  assert.ok(Math.max(...lower.map(v=>v[1]))<Math.min(...upper.map(v=>v[1])));
  assert.equal(fixed(hornz.body,'#e5d21c').length,0);
  const rail=(model,hex)=>{
    const v=fixed(model.body,hex), depths=v.map(p=>p[2]);
    assert.ok(v.some(p=>p[0]<-.1)&&v.some(p=>p[0]>.1),'both metal rails have their own fixed finish');
    assert.ok(Math.max(...depths)-Math.min(...depths)>.4,'the rails run along the chassis');
  };
  rail(base,'#777a80');
  rail(d,'#70563b');
  rail(hornz,'#27292a');
  const scoop=fixed(base.body,'#e5d21c');
  const frontDepth=(min,max)=>Math.max(...scoop.filter(p=>p[1]>min&&p[1]<max).map(p=>p[2]));
  assert.ok(frontDepth(.11,.21)+.025<frontDepth(.015,.055),
    'the top of the lip leans back rather than curling forward');

  // Check along the real indexed mesh in front projection, independent of
  // raster lighting: both mouths must show recess, not a cap at the lip.
  function nearestSurface(model,y){
    const {position}=model.body.attributes, ix=model.body.index.array;let z=-Infinity;
    for(let n=0;n<ix.length;n+=3){
      const [a,b,c]=[ix[n],ix[n+1],ix[n+2]];
      const ax=position.getX(a),ay=position.getY(a),bx=position.getX(b),by=position.getY(b),
        cx=position.getX(c),cy=position.getY(c);
      const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(det)<1e-9) continue;
      const u=((by-cy)*-cx+(cx-bx)*(y-cy))/det;
      const v=((cy-ay)*-cx+(ax-cx)*(y-cy))/det,w=1-u-v;
      if(Math.min(u,v,w)>=-1e-6)z=Math.max(z,u*position.getZ(a)+v*position.getZ(b)+w*position.getZ(c));
    }
    return z;
  }
  for(const model of [base,d,hornz]){
    const top=nearestSurface(model,.101), bottom=nearestSurface(model,-.036);
    assert.ok(Number.isFinite(top)&&top<.413,'upper outlet has measurable throat depth: '+top);
    assert.ok(Number.isFinite(bottom)&&bottom<.489,'lower outlet has measurable throat depth: '+bottom);
  }

});
