import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

test('Bare Swoop closes its distal cross-section, keeps a waist and a lower paddle at every LOD', async () => {
  const {getHairStyle} = await sourceLoadedActorFixture({
    extraExports: "export {getHairStyle} from './src/game/character-geo.js';",
  });
  for (const lod of ['hero','game','far']) {
    const {geo} = getHairStyle({hair:7,hat:0,brows:0},lod);
    const {position,normal,color,aHair,skinIndex,skinWeight} = geo.attributes;
    const isSide = i => color.getZ(i)===2 && color.getX(i)>1.01 && color.getX(i)<2.40;
    const station = i => isSide(i) ? color.getY(i)-1 : -1;
    // In a frontal shot the short fringe is screen-left (negative bind X).
    // Bound the physical lower edge, independent of ink, normals and camera.
    const hem=(from,to)=>{
      let low=Infinity;
      for (let i=0;i<position.count;i++) {
        if (!isSide(i) || color.getY(i)>0.003) continue;
        const az=Math.atan2(position.getX(i),position.getZ(i)-0.012);
        if (az>=from && az<=to) low=Math.min(low,position.getY(i));
      }
      assert.ok(Number.isFinite(low),lod+' has a sampled hem in '+from+'..'+to);
      return low;
    };
    // The opposite (positive X) bridge spans the character's left brow.
    // Its hem stays high and nearly level, then turns down at the eye.
    const bridge=hem(0.28,0.38),corner=hem(0.59,0.62);
    assert.ok(bridge>1.310 && bridge<1.330,lod+' brow is lifted on the long side: '+bridge);
    assert.ok(corner<bridge-0.040 && corner>bridge-0.070,lod+' lock wraps beside the eye: '+corner);
    if (lod!=='far') assert.ok(Math.abs(hem(0.43,0.54)-bridge)<0.012,lod+' fringe stays over the brow up to the turn');
    const point=hem(-1.35,-1.035);
    assert.ok(point>1.20 && point<1.25,lod+' short temple ends beside the eye, not at the jaw: '+point);
    assert.ok(hem(-0.94,-0.65)>point+0.030,lod+' short point rises back onto the brow');
    if (lod!=='far') assert.ok(hem(-1.63,-1.425)>point+0.009,lod+' preserve the exposed notch above the ear');
    assert.ok(geo.index.count/3<={hero:12540,game:4144,far:1014}[lod],lod+' retains the existing triangle budget');
    let inward=0, outward=0, distal=0;
    const width = bounds => {
      const z = [];
      for (let i=0;i<position.count;i++) if(station(i)>bounds[0] && station(i)<bounds[1]) z.push(position.getZ(i));
      assert.ok(z.length>4,`refined section sampled ${lod} ${bounds}`);
      return Math.max(...z)-Math.min(...z);
    };
    assert.ok(width([.63,.86]) > 1.35*width([.41,.56]), `distal breadth is not an inverted straight strip: ${lod}`);
    const edges = new Map();
    for (let p=0;p<geo.index.count;p+=3) {
      const tri = [geo.index.getX(p),geo.index.getX(p+1),geo.index.getX(p+2)];
      for(let k=0;k<3;k++){
        const from=tri[k],to=tri[(k+1)%3];
        if(station(from)<.30||station(to)<.30) continue;
        assert.notEqual(from,to);
        const key=from<to?`${from}:${to}`:`${to}:${from}`, sum=edges.get(key)??[0,0];
        sum[0]++; sum[1]+=from<to?1:-1;
        edges.set(key,sum);
      }
    }
    for(const [count,winding] of edges.values())assert.deepEqual([count,winding],[2,0],`distal side, edge and tip are closed and consistently wound: ${lod}`);
    for(let i=0;i<position.count;i++) if(station(i)>.45) {
      distal++;
      assert.ok([position.getX(i),position.getY(i),position.getZ(i),normal.getX(i),normal.getY(i),normal.getZ(i)].every(Number.isFinite));
      if(aHair.getY(i)>.75 && normal.getX(i)<-.30) inward++;
      if(aHair.getY(i)===0 && normal.getX(i)>.30) outward++;
      const w=[skinWeight.getX(i),skinWeight.getY(i),skinWeight.getZ(i),skinWeight.getW(i)];
      assert.ok(Math.abs(w.reduce((a,b)=>a+b,0)-1)<1e-5);
      assert.ok([skinIndex.getX(i),skinIndex.getY(i),skinIndex.getZ(i),skinIndex.getW(i)].every(Number.isInteger));
    }
    assert.ok(edges.size>38 && distal>30 && inward>8 && outward>8,`physically useful two-sided section ${lod}`);
    // The loft marker is gated to rimless Swoop. Prove the predicate sees it on the
    // bare mesh, so its absence under each rimmed hat is an observed gate, not a no-op.
    const loftCount=hat=>{
      const c=getHairStyle({hair:7,hat,brows:0},lod).geo.attributes.color;
      let n=0;for(let i=0;i<c.count;i++)if(c.getZ(i)===2&&c.getY(i)>1&&c.getX(i)>1.01&&c.getX(i)<2.40)n++;
      return n;
    };
    assert.ok(loftCount(0)>0,`bare Swoop carries the loft marker ${lod}`);
    for(const hat of [1,2,3])assert.equal(loftCount(hat),0,`hat ${hat} keeps the rim-cut cap instead of the bare loft ${lod}`);
  }
});
