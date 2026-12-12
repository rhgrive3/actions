import assert from 'node:assert/strict';
import test from 'node:test';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('the two Knot wraps have local two-tone fabric without changing far color or rig', async () => {
  const {getHairStyle,HEAD_C,BONE_INDEX,G}=await sourceLoadedActorFixture({
    extraExports:"export {getHairStyle,HEAD_C,BONE_INDEX} from './src/game/character-geo.js';",
  });
  for (const quality of ['low','high','ultra']) {
    G.settings.quality=quality;
    for (const lod of ['hero','game','far']) {
      const {geo}=getHairStyle({hair:6,hat:0,brows:0},lod);
      const {position,aTint,color,skinIndex,skinWeight}=geo.attributes;
      const red=[];
      for(let i=0;i<position.count;++i) {
        if(aTint.getX(i)!==-4||position.getY(i)<HEAD_C.y+.14||position.getZ(i)>HEAD_C.z-.02) continue;
        red.push(color.getX(i));
        assert.equal(skinIndex.getX(i),BONE_INDEX.head);
        assert.equal(skinWeight.getX(i),1);
        assert.ok(color.getY(i)>=.63 && color.getY(i)<=.74&&color.getZ(i)>=.024&&color.getZ(i)<=.074);
      }
      assert.ok(red.length>=180,`both wrapped bands remain present at ${quality}/${lod}`);
      if(lod==='far') {
        assert.deepEqual([...new Set(red.map(x=>+x.toFixed(2)))].sort(),[.43,.56],
          'far bands keep both old flat colors');
      } else {
        assert.ok(red.filter(x=>x<.50).length>50&&red.filter(x=>x>.75).length>50,
          'both green ground and gold patches occur across the measured rings');
        assert.ok(new Set(red.map(x=>+x.toFixed(3))).size>10,'patch edges blend rather than toggle color per ring');
      }
    }
  }
});
