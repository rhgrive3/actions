import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const f=sourceLoadedActorFixture({sourceOnly:true,extraExports:
  "export {getHairStyle,BONE_INDEX} from './src/game/character-geo.js';"});
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
test('Both bare Topknot leaves have a real shallow oval recess across multiple loft rings',async()=>{
  const {getHairStyle,BONE_INDEX,G}=await f;
  G.settings.quality='high';
  for(const lod of ['hero','game']){
    const {geo}=getHairStyle({hair:6,hat:0,brows:0},lod);
    const {aHair,position,uv,color,skinIndex,skinWeight}=geo.attributes;
    for(const [leaf,middle] of [[0,.63],[3,.65]]){
      const owns=new Set([BONE_INDEX['hairTip'+leaf],...[0,1,2].map(i=>BONE_INDEX['hair'+leaf+'_'+i])]);
      const rings=new Map();
      for(let i=0;i<position.count;i++){
        const t=color.getX(i),side=uv.getY(i);
        if(aHair.getY(i)!==-2.40625||Math.abs(t-middle)>.084||side>-.89)continue;
        if(![0,1,2,3].some(j=>owns.has(skinIndex.array[4*i+j])&&skinWeight.array[4*i+j]>.018))continue;
        const h=rings.get(t)??[[],[]];h[side<-.99?0:1].push(position.getY(i));rings.set(t,h);
      }
      // Average both opposing rims to remove the natural bank of the leaf.
      // A shallow dish needs a signed inward center AND finite length.
      const ridge=[...rings].filter(([,h])=>h[0].length&&h[1].length>=2&&mean(h[0])-mean(h[1])>.00155);
      assert.ok(ridge.length>=3, lod+' leaf '+leaf+' has a physical recess wider than one ring');
      const t=ridge.map(([k])=>k);
      assert.ok(Math.max(...t)-Math.min(...t)>.054,lod+' leaf '+leaf+' has nonzero length between rim sections');
    }
  }
});
