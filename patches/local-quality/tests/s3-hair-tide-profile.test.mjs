import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const range = a => Math.max(...a) - Math.min(...a);
const position = (p,i) => [p.getX(i),p.getY(i),p.getZ(i)];
function sideSection(g,right,top,fraction) {
  const tri=g.index, P=g.attributes.position;
  const lo=Math.min(...right.map(i=>P.getY(i)));
  const y=lo+(top-lo)*fraction, selected=new Set(right), depth=[];
  for(let j=0;j<tri.count;j+=3){
    const v=[tri.getX(j),tri.getX(j+1),tri.getX(j+2)];
    if(!v.every(i=>selected.has(i)))continue;
    for(const [i,k] of [[0,1],[1,2],[2,0]]){
      const a=position(P,v[i]),b=position(P,v[k]);
      if((a[1]-y)*(b[1]-y)>=0)continue;
      depth.push(a[2]+(b[2]-a[2])*(y-a[1])/(b[1]-a[1]));
    }
  }
  assert.ok(depth.length>8,'section spans the closed outer skin and lining');
  return range(depth);
}
test('Tide free nape is a short group and the blade is not widest high above its round tip', async () => {
  const {G, getHairStyle} = await sourceLoadedActorFixture({
    extraExports:"export {getHairStyle} from './src/game/character-geo.js';",
  });
  G.settings.quality='high';
  for(const lod of ['hero','game']){
    const {geo:g}=getHairStyle({hair:0,hat:0,brows:0},lod);
    const {position:p,color:c,aHair:h}=g.attributes;
    const cap=[], short=[], right=[];
    for(let i=0;i<p.count;i++){
      if(c.getZ(i)!==2)continue;
      if(h.getX(i)===1 && c.getX(i)===0)cap.push(i);
      if(h.getX(i)===1 && c.getX(i)<-.01)short.push(i);
      if(h.getX(i)>1.5 && p.getX(i)>.065)right.push(i);
    }
    const ys=short.map(i=>p.getY(i)), low=Math.min(...ys), high=Math.max(...ys);
    const width=range(cap.map(i=>p.getX(i)));
    const drop=(Math.min(...cap.map(i=>p.getY(i)))-low)/width;
    assert.ok(drop>.135 && drop<.225, `${lod}: nape drops ${drop} crown widths below its cap`);
    const bottom=short.filter(i=>p.getY(i)<=low+.20*(high-low));
    assert.ok(range(bottom.map(i=>p.getX(i)))/width<.59,`${lod}: the lower fifth tapers, not a broad fringe`);
    const sorted=Array.from({length:p.count},(_,i)=>p.getY(i)).sort((a,b)=>a-b);
    const top=sorted.at(-1), crown=Array.from({length:p.count},(_,i)=>i).filter(i=>p.getY(i)>sorted[Math.floor(.68*sorted.length)]);
    const crownW=range(crown.map(i=>p.getX(i)));
    const w22=sideSection(g,right,top,.22)/crownW,w32=sideSection(g,right,top,.32)/crownW;
    assert.ok(w22>.537 && w22<.605,`${lod}: a full lower bulb remains`);
    assert.ok(w32>.43 && w32<.525,`${lod}: width recedes up the upper side of the blade`);
  }
});
