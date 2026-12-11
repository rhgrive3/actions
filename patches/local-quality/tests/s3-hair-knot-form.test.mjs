import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

function triangles(geo, keep = () => true) {
  const p=geo.attributes.position,a=geo.index.array,all=[];
  for(let j=0;j<a.length;j+=3){
    if(!keep(a[j])||!keep(a[j+1])||!keep(a[j+2]))continue;
    all.push([a[j],a[j+1],a[j+2]].map(i=>[p.getX(i),p.getY(i),p.getZ(i)]));
  }
  return all;
}

function rearDepth(faces,x,y,angle=0){
  const c=Math.cos(angle),s=Math.sin(angle);
  const project=([a,b,d])=>[a*c+d*s,b,-a*s+d*c];
  let closest=Infinity;
  for(const f of faces){
    const [a,b,d]=f.map(project);
    const det=(b[1]-d[1])*(a[0]-d[0])+(d[0]-b[0])*(a[1]-d[1]);
    if(Math.abs(det)<1e-12)continue;
    const u=((b[1]-d[1])*(x-d[0])+(d[0]-b[0])*(y-d[1]))/det;
    const v=((d[1]-a[1])*(x-d[0])+(a[0]-d[0])*(y-d[1]))/det;
    const w=1-u-v;
    if(Math.min(u,v,w)>=-1e-7)closest=Math.min(closest,a[2]*u+b[2]*v+d[2]*w);
  }
  return closest;
}

const extrema=(tris,p)=>[Math.min(...tris.flatMap(t=>t.map(p))),Math.max(...tris.flatMap(t=>t.map(p)))];
const vertexKey=p=>p.map(x=>Math.round(x*1e6)).join('/');
function closedPatch(faces) {
  const edges=new Map();
  for(const face of faces)for(let k=0;k<3;k++){
    const edge=[vertexKey(face[k]),vertexKey(face[(k+1)%3])].sort();
    assert.notEqual(edge[0],edge[1],'no collapsed manifold edge');
    const key=edge.join(':');
    edges.set(key,(edges.get(key)||0)+1);
  }
  return edges.size>0&&Array.from(edges.values()).every(x=>x===2);
}

function crossSection(faces, z) {
  const xs=[],ys=[];
  for(const f of faces)for(let k=0;k<3;k++){
    const a=f[k],b=f[(k+1)%3];
    if((a[2]<=z&&z<b[2])||(b[2]<=z&&z<a[2])){
      const t=(z-a[2])/(b[2]-a[2]);xs.push(a[0]+t*(b[0]-a[0]));ys.push(a[1]+t*(b[1]-a[1]));
    }
  }
  return {width:xs.length?Math.max(...xs)-Math.min(...xs):0,highest:Math.max(...ys)};
}

test('Knot keeps an anchored cap with recessed closed nape toes, and widens the leaves after their shared root',async()=>{
  const {getHairStyle,buildFaceSkin,HEAD_C,BONE_INDEX,G}=await sourceLoadedActorFixture({
    extraExports:"export {getHairStyle,HEAD_C,BONE_INDEX} from './src/game/character-geo.js';export {buildFaceSkin} from './src/game/character-face.js';",
  });
  G.settings.quality='high';
  for(const lod of ['hero','game','far']){
    const {geo}=getHairStyle({hair:6,brows:0,hat:0},lod);
    const {aHair,position,skinIndex,skinWeight}=geo.attributes;
    const isToe=i=>Math.abs(aHair.getX(i)-.013)<1e-6&&Math.abs(aHair.getY(i)+.35)<1e-6;
    const cap=triangles(geo,i=>Math.abs(aHair.getX(i)-.012)<1e-6&&Math.abs(aHair.getY(i)+.35)<1e-6);
    const face=triangles(buildFaceSkin(lod).geo);
    const [capLeft,capRight]=extrema(cap,p=>p[0]), W=capRight-capLeft;
    const rear=extrema(cap,p=>p[2])[0];
    for(const side of [-1,1]){
      const nape=triangles(geo,i=>isToe(i)&&Math.sign(position.getX(i))===side);
      assert.ok(closedPatch(nape),lod+' toe has a closed seam and caps');
      const [tip,root]=extrema(nape,p=>p[1]);
      assert.ok(root>HEAD_C.y-.047&&tip<HEAD_C.y-.11,lod+'toe starts under the scalp and reaches the outer hem');
      const x=HEAD_C.x+side*.086;
      const near=HEAD_C.y-.055,far=HEAD_C.y-.105;
      assert.ok(rearDepth(cap,x,near)<rearDepth(nape,x,near),lod+' upper attachment lies behind the cap');
      assert.ok(rearDepth(nape,x,far)+.010<rearDepth(face,x,far),lod+' short lower toe is visible beyond the skin');
    }
    for(let i=0;i<position.count;i++)if(isToe(i)){
      assert.equal(skinIndex.getX(i),BONE_INDEX.head,lod+' toe stays anchored to the head');
      assert.equal(skinWeight.getX(i),1);
    }
    for(const angle of [-Math.PI/6,0,Math.PI/6]) {
      for(const dx of [-.075,-.045,-.015,.015,.045,.075])
        for(const dy of [-.105,-.085,-.055,-.025,.005]) {
          const x=dx+HEAD_C.z*Math.sin(angle),y=HEAD_C.y+dy;
          assert.ok(Number.isFinite(Math.min(rearDepth(cap,x,y,angle),rearDepth(face,x,y,angle))),lod+' central lower-head ray hits the original cap or face');
        }
    }
    if(lod==='hero'){
      // From the front, compare the real depth-visible rim with the skin.
      // Central dip is shallow, not the former generic saw-tooth scallop.
      const frontEdge=x=>{
        for(let dy=.035;dy<.16;dy+=.0008){
          const y=HEAD_C.y+dy, h=rearDepth(cap,-x,y,Math.PI),f=rearDepth(face,-x,y,Math.PI);
          if(Number.isFinite(h)&&h<f)return y;
        }
        throw Error('expected a closed forehead rim');
      };
      const dip=(.5*(frontEdge(-.125*W)+frontEdge(.125*W))-frontEdge(0))/W;
      assert.ok(dip>.006&&dip<.034,'front edge has one shallow measured dip');
    }
    const rears=[];
    for(const j of [0,3]){
      const owned=new Set([BONE_INDEX['hair'+j+'_0'],BONE_INDEX['hair'+j+'_1'],BONE_INDEX['hair'+j+'_2'],BONE_INDEX['hairTip'+j]]);
      const leaf=triangles(geo,i=>aHair.getY(i)===-2.375&&
        [skinIndex.getX(i),skinIndex.getY(i),skinIndex.getZ(i),skinIndex.getW(i)].some((s,k)=>owned.has(s)&&skinWeight.array[4*i+k]>.01));
      const [tip,base]=extrema(leaf,p=>p[2]);rears.push((rear-tip)/W);
      const section=u=>crossSection(leaf,base+(tip-base)*u);
      const width=u=>section(u).width/W;
      if(j===3 && lod==='hero'){
        // A short terminal overshoot can leave a visibly separate ledge. Check
        // slope continuity on the silhouette, not just the control points.
        const y=Array.from({length:33},(_,k)=>section(.72+.256*k/32).highest/W);
        assert.ok(y.every(Number.isFinite));
        let curvature=0;
        for(let k=1;k+1<y.length;k++)curvature=Math.max(curvature,Math.abs(y[k-1]-2*y[k]+y[k+1]));
        assert.ok(curvature<.022,'lower fan ends without a sharp lip or ledge');
      }
      assert.ok(width(.18)<.35&&width(.58)>.39&&width(.58)<.60&&width(.97)<.26,lod+' proximal taper, broad mid-leaf and rounded cut profile');
    }
    assert.ok(rears[0]>.55&&rears[1]>rears[0]+.035&&rears[1]<.75,lod+' lower swept leaf reaches farther rearward without overstretch');
    const covered=getHairStyle({hair:6,brows:0,hat:1},lod).geo.attributes.aHair;
    for(let i=0;i<covered.count;i++)assert.ok(Math.abs(covered.getX(i)-.013)>1e-6||Math.abs(covered.getY(i)+.35)>1e-6,'the brim does not inherit bare nape toes');
  }
});
