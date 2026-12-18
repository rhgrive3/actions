import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Crest: the front winding and both recessed cups exist without pigment', async () => {
  const { getHairStyle, HEAD_C } = await sourceLoadedActorFixture({
    sourceOnly: true, extraExports:"export {getHairStyle, HEAD_C} from './src/game/character-geo.js';",
  });
  const vector = () => HEAD_C.clone().set(0,0,0);
  for (const [lod, sectors, budget] of [['hero',9,12720],['game',6,5240],['far',0,2064]]) {
    const geo = getHairStyle({hair:5,hat:0,brows:0},lod).geo;
    const { position, normal, aHair, skinWeight } = geo.attributes;
    const points = i => vector().fromBufferAttribute(position,i).sub(HEAD_C);
    const tag = i => aHair.getX(i) === -1 ? aHair.getY(i) : 0;
    const spiral = [], crown = [], side = [];
    assert.ok(geo.index.count/3 <= budget,lod+' keeps the avatar triangle budget');
    for (let i=0; i<position.count; i++) {
      if (!tag(i)) continue;
      assert.equal(skinWeight.getX(i),1);
      const p=points(i);
      if (tag(i)===0.5) spiral.push(p);
      else (p.x>0 ? crown : side).push(p);
    }
    if (lod==='far') {
      assert.equal(spiral.length+crown.length+side.length,0,'no subpixel appendages');
      continue;
    }
    // Reconstruct the centreline from the mesh itself. Do not count the UV
    // seam twice or include the two poles. A ring or painted disc cannot pass.
    let angle=0,prev,outer,inner;
    for(let j=0; j<spiral.length-2; j+=sectors+1) {
      const m = spiral.slice(j,j+sectors).reduce((p,q)=>p.add(q),vector()).divideScalar(sectors);
      const x=m.x-0.014, y=m.y-0.145;
      if (prev) angle+=Math.atan2(prev.x*y-prev.y*x,prev.x*x+prev.y*y);
      else outer=Math.hypot(x,y);
      prev={x,y};
      inner=Math.hypot(x,y);
    }
    assert.ok(angle>2.5*Math.PI && outer>0.035 && inner<0.009,lod+' spiral curls into the core');
    for (const cup of [crown,side]) {
      assert.ok(cup.length>16);
      const centre=cup.at(-1), axis=centre.clone().sub(cup.at(-2)).normalize();
      const depth=Math.max(...cup.map(p=>p.clone().sub(centre).dot(axis)));
      assert.ok(depth>0.005 && depth<0.010,lod+' raised lip surrounds a recessed membrane');
      // Raycast the actual scalp and cup along the dish axis. Checking
      // vertex depth alone missed a scalp triangle piercing the membrane.
      const u=vector().set(0,0,1).cross(axis).normalize(), v=axis.clone().cross(u);
      const project=p=>{
        const q=p.sub(centre);
        return [q.dot(u),q.dot(v),q.dot(axis)];
      };
      const radius=Math.max(...cup.map(p=>vector().copy(p).sub(centre).cross(axis).length()));
      assert.ok(cup===crown ? radius>0.028&&radius<0.033 : radius>0.019&&radius<0.023,
        lod+' distinct crown and side seating radii');
      const faces=[];
      for (let j=0;j<geo.index.count;j+=3) {
        const i=geo.index.getX(j);
        if(aHair.getX(i)!==-1 || tag(i)===0.5) continue;
        const [a,b,c]=[i,geo.index.getX(j+1),geo.index.getX(j+2)].map(id=>project(points(id)));
        if ([0,1].some(k=>Math.min(a[k],b[k],c[k])>radius || Math.max(a[k],b[k],c[k])< -radius)) continue;
        faces.push([a,b,c,tag(i)]);
      }
      for (const scale of [0,0.35,0.65]) for(let j=0;j<(scale?16:1);j++) {
        const phi=j*Math.PI/8, x=scale*radius*Math.cos(phi), y=scale*radius*Math.sin(phi);
        const z=[-Infinity,-Infinity];
        for(const [a,b,c,layer] of faces) {
          const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1],det=dx*ey-dy*ex;
          if(Math.abs(det)<1e-12)continue;
          const m=((x-a[0])*ey-(y-a[1])*ex)/det, n=(dx*(y-a[1])-dy*(x-a[0]))/det;
          if(m>=-1e-6&&n>=-1e-6&&m+n<=1.000001) z[layer]=Math.max(z[layer],a[2]+m*(b[2]-a[2])+n*(c[2]-a[2]));
        }
        assert.ok(z.every(Number.isFinite)&&z[1]-z[0]>0.001,lod+' exposed, supported membrane');
      }
    }
    assert.ok(side.at(-1).x<-0.08 && crown.at(-1).y>0.22);
    for (let j=0;j<geo.index.count;j+=3) {
      const ids=Array.from(geo.index.array.subarray(j,j+3));
      if (!tag(ids[0])) continue;
      const [a,b,c]=ids.map(points), n=b.sub(a).cross(c.sub(a));
      const vn=ids.reduce((s,i)=>s.add(vector().fromBufferAttribute(normal,i)),vector());
      assert.ok(n.dot(vn)>0,lod+' nondegenerate face and coherent winding');
    }
    const hatted=getHairStyle({hair:5,hat:1,brows:0},lod).geo.attributes.aHair;
    for(let i=0;i<hatted.count;i++) assert.notEqual(hatted.getX(i),-1,'covered styles keep their original cap');
  }
});
