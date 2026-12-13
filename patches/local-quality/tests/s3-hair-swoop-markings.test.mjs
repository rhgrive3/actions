import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {readSource} from '../../reliability/tests/hud-fixture.mjs';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Swoop flecks sample the exterior loft and never sculpt the surface or paint reflected light', async () => {
  const name='src/game/character-mats.js';
  const s=adaptBuildSource(name,readSource(name));
  const start=s.indexOf('vec2 swoopUV'),end=s.indexOf('iwSwoopCoat=',start);
  assert.ok(start>=0&&end>start);
  const clip=s.slice(start,end);
  // atan(head.x,head.z) jumps from -pi to +pi on the nape. A one-sided
  // temple mask there changes the normal and leaves a vertical highlight.
  const temple=clip.match(/float leftK=smoothstep\(([-.\d]+),([-.\d]+),ang\)\*\(1\.0-smoothstep\(([-.\d]+),([-.\d]+),ang\)\);/);
  assert.ok(temple,'the short fold fades out on both sides of the temple');
  const [back,ear,brow,front]=temple.slice(1).map(Number);
  assert.ok(-Math.PI<back && back<ear && ear<=-Math.PI/2 && -Math.PI/2<brow && brow<front && front<=0,
    'the mask covers the short temple but not the rear wrap or the opposite side');
  assert.match(clip,/vec2 swoopFoot=fwidth\(swoopUV\);\s*if \(swoopCap\)/);
  assert.match(clip,/waveOuter=1\.0-smoothstep\(\.04,\.36,inner\)/);
  assert.match(clip,/outside=mix\(outside,fleck,[^\n]*waveFleck\*waveOuter/);
  assert.match(clip,/diffuseColor\.rgb=mix\(outside,mix\(liningTan,rind,[^\n]+,0\.92\*inner\)/);
  assert.doesNotMatch(clip,/iwH\s*\+=|iwSaucerLip\s*=|Emissive|specularColor/i);
  const spots=Array.from(clip.matchAll(/swoopUV-vec2\(([.\d]+),([.\d]+)\)\)\*vec2\(([.\d]+),([.\d]+)\)/g),a=>a.slice(1).map(Number));
  assert.ok(spots.length>=8 && spots.length<=12);
  assert.ok(spots.filter(([u,f])=>u>=.59&&u<=.93&&f>=.42&&f<=.91).length>=6,'the true near-side UVs have enough coverage');
  assert.ok(spots.every(([u,f,ru,rf])=>u>.52&&u<.96&&f>.30&&f<.94&&ru>=19&&rf>=7.4),'each mark remains bounded by the bulb');
  assert.equal(spots.filter(([u,f,ru,rf])=>ru<21&&rf<8).length,1,'one distinctly wider spot, not a blanket enlargement');
  assert.match(clip,/primaryFleck=1\.0-smoothstep\([^\n]+dot\(wc,wc\)/);


  const {getHairStyle}=await sourceLoadedActorFixture({extraExports:"export {getHairStyle} from './src/game/character-geo.js';"});
  for (const lod of ['far','hero','game']){
    const count=(hat=0)=>{
      const {geo}=getHairStyle({hair:7,hat,brows:0},lod);
      const {color,aHair}=geo.attributes;
      let outer=0,inner=0;
      for(let i=0;i<color.count;i++){
        const tag=color.getX(i), u=color.getY(i)-1, v=(tag-1.40)/.92;
        if(tag>1.01&&tag<2.4&&u>.58&&u<.96&&v>.45&&v<.88){
          if(aHair.getY(i)<.05)outer++;
          if(aHair.getY(i)>.86&&aHair.getY(i)<1.01)inner++;
        }
      }
      return [outer,inner];
    };
    assert.ok(count().every(n=>n>0),lod+' receives dorsal UVs and independent lining');
    assert.deepEqual(count(1),[0,0],lod+' brim intentionally keeps original material');
  }
});
