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
      let finish = 0, crest = 0, swoop = 0, low = 0;
      for (let i=0; i<position.count; ++i) {
        assert.ok(Number.isFinite(position.getX(i)+position.getY(i)+position.getZ(i)));
        assert.ok(Number.isFinite(normal.getX(i)+normal.getY(i)+normal.getZ(i)));
        const sum=skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i)+skinWeight.getW(i);
        assert.ok(Math.abs(sum-1)<2e-6, `normalized weights for ${hair} / ${hat} / ${lod}`);
        if (aHair.getY(i) === -2.25) ++finish;
        if (aHair.getX(i) === -1) {
          ++crest;
          assert.equal(skinIndex.getX(i),BONE_INDEX.head,'Crest roll shares the scalp rig');
          assert.equal(skinWeight.getX(i),1);
        }
        if (color.getX(i)>1.01 && color.getZ(i)===2 && aTint.getX(i)>-1) ++swoop;
        if (aTint.getX(i)>-0.20 && position.getY(i)<1.015) {
          ++low;
          if (hair===7 && hat===0) assert.ok(position.getX(i)>0, 'long Wave analogue on the character left');
        }
      }
      assert.equal(finish>0,hat===0&&(hair===4||hair===6));
      assert.equal(crest>0,hat===0&&hair===5);
      assert.equal(swoop>0,hat===0&&hair===7);
      if (hair===7 && hat===0) assert.ok(low>5,'visible lower side lock at every tier');
    }
  }
});
