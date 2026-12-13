import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceLoadedActorFixture} from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

// Measured shell-to-sample residual is about 2e-4; a gap exposing a deeper layer is far larger.
const TEMPLE_HIT_TOLERANCE=0.003;
const f=sourceLoadedActorFixture({sourceOnly:true,extraExports:
  "export {getHairStyle,headSurf,HEAD_C} from './src/game/character-geo.js'; export {hairline,buildFaceSkin} from './src/game/character-face.js';"});
test('Bare Topknot temple lip falls narrowly in front of each ear, not over the cheek', async()=>{
  const {G,THREE,getHairStyle,headSurf,HEAD_C,hairline,buildFaceSkin}=await f;
  G.settings.quality='high';
  const probe=new THREE.Vector3();
  for(const [lod,col] of [['hero',112],['game',72]]){
    const {geo}=getHairStyle({hair:6,hat:0,brows:0},lod);
    const {uv,position,aHair}=geo.attributes;
    for(const side of [-1,1]){
      let fringe=0, rise=0, n=0;
      const cuts=[];
      // The first cap loop is the closed-in skin seat. Read its actual
      // projected height relative to the same smooth head envelope.
      for(let i=0;i<=col;i++){
        assert.ok(Math.abs(aHair.getY(i)+0.35546875)<1e-6, 'bare Knot cap');
        const u=uv.getX(i),v=uv.getY(i),az=Math.atan2(u,v);
        if(Math.sign(az)!==side)continue;
        const a=Math.abs(az), b=u*u+v*v, el=Math.asin((1-b)/(1+b));
        headSurf(az,el,-0.0048,probe);
        const drop=probe.y-position.getY(i);
        if(a>1.16&&a<1.42)cuts.push([a,drop]);
        if(a>.91&&a<1.13)fringe=Math.max(fringe,drop);
        if(a>.90&&a<1.07){rise+=el+0.012-hairline(az);n++;}

      }
      cuts.sort((a,b)=>a[0]-b[0]);
      const [azPeak,peak]=cuts.reduce((best,q)=>q[1]>best[1]?q:best);
      // Measuring the entire old rectangular span as one depth rewards a
      // broad ledge. Measure its rooted center and actual tapered shoulders.
      assert.ok(azPeak>1.24&&azPeak<1.31&&peak>.025&&peak<.033,
        `${lod} descending rooted center at expected ear-front location: ${azPeak}/${peak}`);
      const half=cuts.filter(([,y])=>y>peak/2);
      const width=half.at(-1)[0]-half[0][0];
      assert.ok(half.length>=2&&width>.028&&width<.121,
        `${lod} nonzero narrow where tip is deepest: ${width}`);
      assert.ok(cuts[0][1]<.006&&cuts.at(-1)[1]<.006,lod+' flush joins on both terminal sides');
      assert.ok(n && rise/n>.11,lod+' the upper side begins above the original round shelf');
      assert.ok(fringe<.006,lod+' no large descending flap above the cheek');

    }
    // Both actual meshes must cover rays on both sides of the moved boundary.
    // Raising the old skirt forward without a seated scalp would fail here.
    const face=buildFaceSkin(lod).geo;
    const tris=[];
    for(const g of [geo,face]){
      const ids=g.index.array,p=g.attributes.position;
      const a=g.getAttribute('aHair');
      for(let j=0;j<ids.length;j+=3){
        const ii=[ids[j],ids[j+1],ids[j+2]];
        if(a&&!ii.every(i=>Math.abs(a.getY(i)+.35546875)<1e-6))continue;
        const tt=ii.map(i=>new THREE.Vector3().fromBufferAttribute(p,i));
        tris.push(new THREE.Triangle(...tt));
      }
    }
    const dir=new THREE.Vector3(), P=new THREE.Vector3(), ray=new THREE.Ray(HEAD_C,dir);
    for(const side of [-1,1])for(const a of [.76,.87,.96,1.05,1.15,1.27,1.36]){
      const az=side*a;
      for(const delta of [-.07,-.035,0,.035,.07,.105,.14,.17]){
        headSurf(az,hairline(az)+delta,0,P);dir.copy(P).sub(HEAD_C).normalize();
        // The covering hit must be the shell at the sampled boundary point, not a
        // farther scalp/face layer behind a gap.
        const target=P.distanceTo(HEAD_C), hit=new THREE.Vector3();
        const gap=Math.min(...tris.map(({a,b,c})=>ray.intersectTriangle(a,b,c,false,hit)?Math.abs(hit.distanceTo(HEAD_C)-target):Infinity));
        assert.ok(gap<TEMPLE_HIT_TOLERANCE,
          lod+' no missing scalp or skin near the temple '+az+','+delta+' (hit '+gap.toFixed(4)+' from the sampled point)');
      }
    }
  }
});
