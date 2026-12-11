import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const fixture = () => sourceLoadedActorFixture({
  extraExports: "export {getHairStyle, REST} from './src/game/character-geo.js';",
});
const layers = ['hero', 'game', 'far'];
const disc = (hair, color, i) => hair.getY(i) >= 1 && color.getY(i) === 0.5 && color.getZ(i) === 0;

test('Twin opens two compact, mirrored folded ribbons per side without floating cups', async () => {
  const { getHairStyle, REST, G } = await fixture();
  G.settings.quality = 'high';
  for (const lod of layers) {
    const { geo, rest } = getHairStyle({ hair: 2, brows: 0, hat: 0 }, lod);
    const { position, color, aHair, skinWeight } = geo.attributes;
    let ribbon = 0, left = 0, right = 0;
    for (let i = 0; i < position.count; i++) {
      assert.ok(!disc(aHair,color,i), 'the bare high loops do not retain the old dotted cup discs');
      if (aHair.getY(i) !== -3 || aHair.getZ(i) <= 1.04) continue;
      assert.equal(color.getY(i), 0, 'ribbon tag belongs only to solid folded surfaces');
      if(position.getX(i) < -0.19) left++;
      if(position.getX(i) > 0.19) right++;
      const sum = skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i)+skinWeight.getW(i);
      assert.ok(Number.isFinite(sum) && Math.abs(sum-1) < 1e-5, 'fold material remains on normalized rig weights');
      ribbon++;
    }
    assert.ok(ribbon > 0 && left > 0 && right > 0, `both sides retain solid loop surfaces at ${lod}`);
    for (const [a, b] of [[0,1],[4,5]]) {
      for (const f of [i=>`hair${i}_1`,i=>`hair${i}_2`,i=>`hairTip${i}`]) {
        const p = rest[f(a)], q = rest[f(b)];
        assert.ok(Math.abs(p.x+q.x) < 0.001 && Math.abs(p.y-q.y)+Math.abs(p.z-q.z) < 0.001, 'left and right rest bends are mirrored');
      }
      const high = rest[`hair${a}_1`], root = rest[`hair${a}_0`], tip = rest[`hairTip${a}`];
      assert.ok(high.y > REST.earL.y + 0.06 && high.y > root.y + 0.035, 'fold rises clearly above the ear and its root');
      assert.ok(tip.y < high.y - 0.07 && tip.y > REST.earL.y - 0.065, 'the return is visible but does not drop toward the shoulder');
    }
    // Both loops approach the same tie near the crown. Their arcs must then
    // diverge in depth so the viewer can read separate folded ribbons in profile.
    assert.ok(rest.hair0_2.distanceTo(rest.hair4_2) > 0.040, 'both arcs separate on the outer bend');
    assert.ok(rest.hairTip0.distanceTo(rest.hairTip4) > 0.070, 'the two visible ends do not share a trajectory');
  }
});

test('Twin brim variant retains the old low tail, geometry cups and printed LODs', async () => {
  const { getHairStyle, REST, G } = await fixture();
  G.settings.quality = 'high';
  for (const hat of [1,2,4]) {
    for (const lod of layers) {
      const {geo, rest} = getHairStyle({hair:2, brows:0, hat}, lod);
      const {position, color, aHair} = geo.attributes;
      let print = 0;
      const left = new Set(), right = new Set();
      for (let i=0;i<position.count;i++) {
        assert.ok(aHair.getY(i) !== -3 || aHair.getZ(i) <= 1.04, 'the silver return tag never reaches the protected brim variant');
        if (disc(aHair,color,i)) (position.getX(i)<0 ? left : right).add(Math.round(color.getX(i)*1000));
        if (aHair.getY(i) === -3 && color.getY(i) === 1 && color.getX(i)>0.58) print++;
      }
      if (lod === 'hero') {
        for (const side of [left,right]) assert.deepEqual([...side].sort((a,b)=>a-b),[520,645,770,895]);
      } else {
        assert.equal(left.size+right.size,0);
        assert.ok(print, 'only the painted cup layout remains at distance');
      }
      assert.ok(rest.hairTip0.y < REST.earL.y - 0.18, 'fold design does not leak under brim');
      assert.ok(Math.abs(rest.hair4_1.x) < 0.005, 'no extra return rig under brim');
    }
  }
});
