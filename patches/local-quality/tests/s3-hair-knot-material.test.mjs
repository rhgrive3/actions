import test from 'node:test';
import assert from 'node:assert/strict';
import {readSource} from '../../reliability/tests/hud-fixture.mjs';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';

test('Knot flecks are dyed onto the visible outer leaves, not onto the ventral tissue', async () => {
  const name='src/game/character-mats.js';
  const s=adaptBuildSource(name,readSource(name));
  const start=s.indexOf('if (knotFold) {'),end=s.indexOf('} else {',start);
  assert.ok(start>0&&end>start);
  const branch=s.slice(start,end);
  assert.match(branch,/outsideKnot = 1\.0 - smoothstep\(0\.08, 0\.40, innerFold\)/);
  assert.match(branch,/knotCloseTissue = abs\(vHair.y \+ 2\.40625\)/);
  assert.match(branch,/knotCream,tc,0\.045\), innerFold \* smoothstep/);
  assert.match(branch,/fwidth\(knotUV\)/);
  assert.match(branch,/knotMauve,\s*[.\d]+\*knotFleck\*outsideKnot\*smoothstep/);
  assert.doesNotMatch(branch,/\biwH\s*\+=|\biwSaucerLip\s*=|\biwSuck\s*=|emissive/i);
  assert.ok(s.indexOf('float outsideKnot',start+branch.length)===-1,'only one owner scope');

  const {getHairStyle} = await sourceLoadedActorFixture({
    extraExports:"export {getHairStyle} from './src/game/character-geo.js';",
  });
  for (const lod of ['hero','game','far']) {
    for (let style=0;style<8;style++) {
      const {geo}=getHairStyle({hair:style,hat:0,brows:0},lod);
      const {aHair,color}=geo.attributes, signed=[0,0];
      let ventral=0;
      for(let i=0;i<aHair.count;i++){
        const marker=aHair.getY(i);
        if (!(marker>-2.47&&marker<-2.30)) continue;
        assert.equal(style,6,'the Knot material marker is exclusive');
        const t=color.getX(i), inner=-color.getY(i), side=color.getZ(i)*2-1;
        if(inner>=0.90)ventral++;
        if(t>=0.55&&t<=0.83&&inner<0.17&&Math.abs(side)>0.53)
          signed[side<0?0:1]++;
      }
      if(style===6){
        assert.ok(signed[0]>0&&signed[1]>0,'both outward normals carry pigment coordinates at '+lod);
        assert.ok(ventral>0,'there is also a real untinted underside at '+lod);
      }
    }
  }
});
