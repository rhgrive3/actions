import assert from 'node:assert/strict';
import test from 'node:test';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('S3 orbit variants keep their owned folds, scalp marker and long side across three LODs', async () => {
  const {getHairStyle, BONE_INDEX} = await sourceLoadedActorFixture({
    extraExports: "export {getHairStyle, BONE_INDEX} from './src/game/character-geo.js';",
  });
  for (const lod of ['hero', 'game', 'far']) {
    for (const hair of [4,5,6,7]) for (const hat of [0,1,3]) {
      const {geo} = getHairStyle({hair,hat,brows:0}, lod);
      const {position, normal, aHair, color, aTint, skinIndex, skinWeight} = geo.attributes;
      const finish = new Set();
      let crest = 0, swoop = 0, low = 0, ponyCuff = 0, knotNape = 0, ventral = 0, dorsal = 0;
      for (let i=0; i<position.count; ++i) {
        assert.ok(Number.isFinite(position.getX(i)+position.getY(i)+position.getZ(i)));
        assert.ok(Number.isFinite(normal.getX(i)+normal.getY(i)+normal.getZ(i)));
        const sum=skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i)+skinWeight.getW(i);
        assert.ok(Math.abs(sum-1)<2e-6, `normalized weights for ${hair} / ${hat} / ${lod}`);
        const mark=aHair.getY(i);
        const knotFinish=mark===-2.375||mark===-2.40625;
        if (knotFinish||[-2.25,-2.1875,-2.265625,-2.1953125].includes(mark)) {
          assert.equal(hair,knotFinish ? 6 : 4,'fold pigment cannot leak to other styles');
          assert.equal(hat,0,'covered profiles retain their original material');
          finish.add(mark);
          if (knotFinish) {
            assert.ok(color.getY(i)>=-1 && color.getY(i)<=0,'Knot mask cannot activate printed suckers');
            if (color.getY(i)<-.70) ++ventral;
            if (color.getY(i)>-.18) ++dorsal;
          }
        }
        if (aHair.getX(i) === -1) {
          ++crest;
          assert.equal(skinIndex.getX(i),BONE_INDEX.head,'Crest roll shares the scalp rig');
          assert.equal(skinWeight.getX(i),1);
        }
        if (color.getZ(i)===2 && aTint.getX(i)>-1) {
          if (color.getX(i)>1.01 && color.getX(i)<2.4) ++swoop;
          if (color.getX(i)>2.54 && color.getX(i)<2.66) ++ponyCuff;
        }
        if (Math.abs(aHair.getY(i) + 0.35)<1e-6) ++knotNape;
        if (aTint.getX(i)>-0.20 && position.getY(i)<1.015) {
          ++low;
          if (hair===7 && hat===0) assert.ok(position.getX(i)>0, 'long Wave analogue on the character left');
        }
      }
      const expectedFinish = hat !== 0 ? [] : hair === 6 ? (lod === 'far' ? [-2.375] : [-2.40625]) : hair !== 4 ? []
        : lod === 'far' ? [-2.25,-2.1875] : [-2.265625,-2.1953125];
      assert.deepEqual([...finish].sort((a,b)=>a-b),expectedFinish,
        `main and spur masks must be distinct and LOD-owned for ${hair}/${hat}/${lod}`);
      assert.equal(crest>0,hat===0&&hair===5);
      assert.equal(swoop>0,hat===0&&hair===7);
      assert.equal(ponyCuff>0,hat===0&&hair===4);
      assert.equal(knotNape>0,hat===0&&hair===6);
      if (hair===6 && hat===0) assert.ok(ventral>8 && dorsal>8,'fold contains both tissue and ink surfaces');
      if (hair===7 && hat===0) assert.ok(low>5,'visible lower side lock at every tier');
    }
  }
});
