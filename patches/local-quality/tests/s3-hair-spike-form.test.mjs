import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const fixture = sourceLoadedActorFixture({
  sourceOnly: true,
  extraExports: "export {getHairStyle, getKidShared, HEAD_C} from './src/game/character-geo.js'; export { applyStyleUniforms } from './src/game/character-style.js'; export { makeCharUniforms } from './src/game/character-mats.js';",
});

// Collapse only coincident UV seam/pole copies, then independently check each
// component is a closed valid mesh whose underside seats into the real cap.
function verifySweptFolds(p, pouches, cap, trianglesPer, lod) {
  const point=i=>[p.getX(i),p.getY(i),p.getZ(i)];
  const weld=xyz=>xyz.map(v=>Math.round(v*1e6)).join(',');
  const indexed=pouches.map(tri=>tri.map(point));
  const parents=new Map(), keys=indexed.map(tri=>tri.map(weld));
  const root=v=>{while(parents.get(v)!==v)v=parents.get(v);return v;};
  const edges=new Map();
  for(let i=0;i<keys.length;i++){
    const [a,b,c]=keys[i];
    assert.equal(new Set([a,b,c]).size,3,`${lod}: no collapsed vertex edge`);
    const [A,B,C]=indexed[i],u=B.map((v,j)=>v-A[j]),v=C.map((v,j)=>v-A[j]);
    const area2=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
    assert.ok(area2>1e-8,`${lod}: all pouch faces have finite area`);
    for(const k of [a,b,c]) if(!parents.has(k))parents.set(k,k);
    for(const [x,y] of [[a,b],[b,c],[c,a]]) {
      parents.set(root(y),root(x));
      const key=[x,y].sort().join('/');
      edges.set(key,(edges.get(key)||0)+1);
    }
  }
  for(const n of edges.values())assert.equal(n,2,`${lod}: every pouch edge closed`);
  const components=new Map();
  for(let i=0;i<keys.length;i++){
    const k=root(keys[i][0]);
    if(!components.has(k))components.set(k,[]);
    components.get(k).push(indexed[i]);
  }
  assert.equal(components.size,3,`${lod}: three separately sculpted pouches`);
  const cap3=cap.map(tri=>tri.map(point));
  const depth=(tris,x,y)=>tris.flatMap(([a,b,c])=>{
    const d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
    if(Math.abs(d)<1e-12)return [];
    const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d;
    const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d;
    const w=1-u-v;
    return Math.min(u,v,w)>=-1e-8?[u*a[2]+v*b[2]+w*c[2]]:[];
  });
  for(const tris of components.values()){
    assert.equal(tris.length,trianglesPer,`${lod}: no unbounded tessellation of decorative parts`);
    const points=tris.flat();
    const front=points.reduce((a,b)=>b[2]>a[2]?b:a), end=points.reduce((a,b)=>b[2]<a[2]?b:a);
    const reach=front[2]-end[2];
    assert.ok(reach>0.242 && reach<0.33,`${lod}: the full forehead-to-crown fold extends backward`);
    assert.ok(end[1]>front[1]+0.054,`${lod}: the connected front fold ends up-swept, not drooping or level`);
    const faceOn=z=>{
      const hits=[];
      for(const tri of tris)for(let i=0;i<3;i++){
        const a=tri[i],b=tri[(i+1)%3];
        if((a[2]-z)*(b[2]-z)>=0)continue;
        const f=(z-a[2])/(b[2]-a[2]);
        hits.push([a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1])]);
      }
      assert.ok(hits.length>5,`${lod}: geometry is continuous through every measured section`);
      return [0,1].map(i=>Math.max(...hits.map(q=>q[i]))-Math.min(...hits.map(q=>q[i])));
    };
    const shoulder=faceOn(front[2]-reach*0.43), blade=faceOn(front[2]-reach*0.90);
    assert.ok(blade[0]<0.8*shoulder[0] && blade[1]<0.55*shoulder[1],`${lod}: rear edge actually tapers in both axes`);
    const xy=[0,1].map(i=>[Math.min(...tris.flatMap(t=>t.map(v=>v[i]))),Math.max(...tris.flatMap(t=>t.map(v=>v[i])))]);
    let anchored=0;
    for(const u of [0.32,0.50,0.68])for(const v of [0.32,0.50,0.68]){
      const x=xy[0][0]+u*(xy[0][1]-xy[0][0]), y=xy[1][0]+v*(xy[1][1]-xy[1][0]);
      const wall=Math.max(...depth(cap3,x,y)), pouch=depth(tris,x,y);
      if(Math.min(...pouch)+0.001<wall && wall+0.001<Math.max(...pouch))anchored++;
    }
    assert.ok(anchored>=2,`${lod}: scalp actually intersects the pouch at ${anchored}/9 inner rays, not a floating shell`);
  }
}

test('Spike has three connected front ridges and three separately hinged rear wedges at every LOD', async () => {
  const { G, getHairStyle, HEAD_C } = await fixture;
  G.settings.quality = 'high';
  const endBounds = [];
  const farRig=getHairStyle({hair:1,hat:0,brows:0},'far');
  const chainDigest=({rest,meta})=>JSON.stringify({
    rest:Object.entries(rest).map(([k,v])=>[k,v.toArray()]),
    meta:meta.map(({dir,len,K,G})=>[dir.toArray(),len,K,G]),
  });
  for (const [lod, budget, pouchPer] of [['hero', 9000, 252], ['game', 6300, 100], ['far', 2650, 0]]) {
    const { geo, rest, meta } = getHairStyle({hair: 1, hat: 0, brows: 0}, lod);
    const { position: p, aHair, color } = geo.attributes;
    assert.equal(meta.length, 3, 'there are no duplicate under-crown spring chains');
    assert.equal(chainDigest({rest,meta}),chainDigest(farRig),
      `${lod}: near loft must not retarget shared hair bind pivots or spring metadata`);
    const indices = geo.index.array;
    // All three swept folds use the same batch with a distinct material tag.
    const isPayload = i => aHair.getY(i) === -4.875;
    const isQuiff = i => aHair.getY(i) === -5;
    const isScalpTag = i => isPayload(i) || isQuiff(i) || (aHair.getY(i) === -6 && color.getZ(i) === 2);
    const parts=new Map(), scalpTris=[];
    const parent=Uint32Array.from({length:p.count},(_,i)=>i);
    const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
    for (let j=0;j<indices.length;j+=3) {
      const tri = [indices[j],indices[j+1],indices[j+2]];
      if(!tri.every(isScalpTag))continue;
      for(const b of tri.slice(1))parent[root(b)]=root(tri[0]);
      scalpTris.push(tri);
    }
    for(const tri of scalpTris){
      const k=root(tri[0]);
      if(!parts.has(k))parts.set(k,[]);
      parts.get(k).push(tri);
    }
    // Classify complete indexed components, not individual triangles: parts
    // of the continuous cap can legitimately also have the same color.
    const pouches=[], cap=[];
    for(const part of parts.values()){
      if(part.every(tri=>tri.every(isPayload))&&part.some(tri=>tri.some(i=>p.getZ(i)>HEAD_C.z+0.05)))pouches.push(...part);
      else cap.push(...part.filter(tri=>!tri.some(isQuiff)));
    }
    const pouchVerts=new Set(pouches.flat());
    const isScalp=i=>isScalpTag(i)&&!pouchVerts.has(i);
    assert.equal(pouches.length, 3*pouchPer, `${lod}: three bounded closed supplements, none at far LOD`);
    assert.ok(indices.length/3-pouches.length <= budget, `${lod}: original cap/tentacle triangle budget`);
    if (pouches.length) verifySweptFolds(p, pouches, cap, pouchPer, lod);
    const referenced = [...new Set(indices)];
    const used = referenced.filter(isQuiff);
    const front = referenced.filter(i => isScalp(i) && !isQuiff(i) && p.getZ(i) > HEAD_C.z + 0.037);
    assert.ok(used.length > 190, `${lod}: all the rear wedges are emitted`);
    const peak = Math.max(...front.map(i => p.getY(i)));
    const scalp = referenced.filter(i => isScalp(i) && !isQuiff(i));
    const high = scalp.reduce((a,i) => p.getY(i)>p.getY(a)?i:a,scalp[0]);
    assert.ok(p.getZ(high) < HEAD_C.z - 0.074 && p.getZ(high) > HEAD_C.z - 0.15,
      'the swept crown apex is behind the head center, not above the forehead');

    const back = Math.min(...used.map(i => p.getZ(i)));
    const spread = Math.max(...used.map(i => p.getX(i))) - Math.min(...used.map(i => p.getX(i)));
    assert.ok(peak > HEAD_C.y + 0.226 && peak < HEAD_C.y + 0.31, 'the raised front is part of the connected scalp');
    for (const sign of [-1, 1]) {
      const top = Math.max(...front.filter(i=>sign*(p.getX(i)-HEAD_C.x)>0.085).map(i=>p.getY(i)));
      assert.ok(top > HEAD_C.y + 0.177 && top < peak - 0.010, 'the front side lobes sit below the middle one');
    }
    assert.ok(Math.max(...used.map(i => p.getZ(i))) < HEAD_C.z - 0.029, 'hinged wedges must not reach the forehead');
    assert.ok(back < HEAD_C.z - 0.245 && spread > 0.24 && spread < 0.37, 'three back leaves overhang a short scalp');
    endBounds.push({ peak, back });
    const tips = [];
    for (let si = 0; si < 3; si++) {
      const origin = rest[`hair${si}_0`], tip = rest[`hairTip${si}`];
      assert.ok(origin.z < HEAD_C.z - 0.040 && origin.z - tip.z > 0.11, 'each hinge starts on the back half and sweeps toward the nape');
      assert.ok(tip.y > HEAD_C.y + 0.076, 'even the low outer wedges stay above the ears');
      tips.push(tip);
    }
    for (const i of [0, 2]) {
      if(lod==='far')assert.ok(tips[i].y<tips[1].y-0.024,'far LOD keeps its original low branch');
      else {
        const origin=rest[`hair${i}_0`], side=i===0?-1:1;
        const edge=used.filter(j=>color.getY(j)>0.5 && color.getX(j)>0.93 && side*(p.getX(j)-HEAD_C.x)>0);
        assert.ok(edge.length>8,`${lod}: the distinct distal section stays present`);
        const average=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
        assert.ok(average(edge.map(j=>p.getY(j)))>origin.y+0.048
          && average(edge.map(j=>side*(p.getX(j)-HEAD_C.x)))>Math.abs(origin.x-HEAD_C.x)+0.047,
          'actual mesh leaves fan up and out without changing the shared bind pivots');
      }
      assert.ok(tips[i].z > tips[1].z + 0.041, 'the outer wings do not reach as far back as the middle leaf');
    }

    // Collapse only double-written UV seam coordinates. Every exposed lobe edge
    // must meet two triangles; the single designed open rim is against head skin.
    const edgeUse = new Map();
    const point = i => [p.getX(i), p.getY(i), p.getZ(i)].map(v => Math.round(v * 1e6)).join(',');
    for (let row = 0; row < indices.length; row += 3) {
      const tri = [indices[row], indices[row + 1], indices[row + 2]];
      if (!tri.every(isScalp)) continue;
      for (let i = 0; i < 3; i++) {
        const a = tri[i], b = tri[(i + 1) % 3], A = point(a), B = point(b);
        if (A === B) continue;
        const key = A < B ? A + '/' + B : B + '/' + A;
        const entry = edgeUse.get(key) || { count: 0, lobe: false };
        entry.count++;
        entry.lobe ||= isQuiff(a) || isQuiff(b);
        edgeUse.set(key, entry);
      }
    }
    for (const { count, lobe } of edgeUse.values()) {
      assert.ok(count <= 2, `${lod}: closed graft does not overlap a neighboring root`);
      if (lobe) assert.equal(count, 2, `${lod}: no open tube or seam at a lobe root`);
    }
  }
  for (const b of endBounds.slice(1)) {
    assert.ok(Math.abs(b.peak - endBounds[0].peak) < 0.008, 'the crown does not pop between tiers');
    assert.ok(Math.abs(b.back - endBounds[0].back) < 0.008, 'the pointed rear ends survive simplification');
  }
});

test('Spike keeps the old hat-compatible low locks, not the new un-hatted crown', async () => {
  const { G, getHairStyle } = await fixture;
  G.settings.quality = 'high';
  for (const lod of ['hero', 'game', 'far']) for (const hat of [1, 2, 3, 4]) {
    const { geo, meta } = getHairStyle({ hair: 1, hat, brows: 0 }, lod);
    assert.ok(meta.length <= 3, 'hats do not get six overlapping moving strands');
    const { aHair } = geo.attributes;
    for (let i = 0; i < aHair.count; i++) assert.ok(aHair.getY(i) > -4.5, 'grafted quiffs cannot poke out through hats');
  }
});

test('Spike late rear pitch raises only the free profile, with exact prior reach and skeleton', async () => {
  const extraExports="export {getHairStyle,getRestPositions,getBoneInverses} from './src/game/character-geo.js';";
  const original=(rel,raw)=>{
    const s=adaptBuildSource(rel,raw);
    if(rel!=='src/game/character-geo.js')return s;
    const lift="      if (spike && D.lod !== 'far') y += si === 1 ? 0.034*sstep(0.59,0.99,t) : 0.037*sstep(0.52,0.95,t);\n";
    assert.equal(s.split(lift).length,2);
    return s.replace(lift,'');
  };
  const [a,b]=[await sourceLoadedActorFixture({sourceOnly:true,extraExports,transform:original}),await sourceLoadedActorFixture({sourceOnly:true,extraExports})];
  const bytes=v=>Buffer.from(v.array.buffer,v.array.byteOffset,v.array.byteLength);
  const rest=v=>JSON.stringify(Object.entries(v).map(([k,p])=>[k,p.toArray()]));
  for(const style of [{hair:1,hat:0},{hair:1,hat:1},{hair:0,hat:0},{hair:2,hat:0}]){
    assert.equal(rest(a.getRestPositions(style)),rest(b.getRestPositions(style)));
    assert.equal(JSON.stringify(a.getBoneInverses(style)),JSON.stringify(b.getBoneInverses(style)));
    for(const lod of ['hero','game','far']){
      const A=a.getHairStyle(style,lod),B=b.getHairStyle(style,lod),p=A.geo.attributes.position,q=B.geo.attributes.position;
      assert.equal(JSON.stringify(A.meta),JSON.stringify(B.meta),'exact spring direction and length');
      assert.deepEqual(bytes(A.geo.index),bytes(B.geo.index));
      assert.deepEqual(bytes(A.geo.attributes.uv),bytes(B.geo.attributes.uv));
      const changed=style.hair===1&&!style.hat&&lod!=='far';
      if(!changed){
        for(const k of Object.keys(A.geo.attributes))assert.deepEqual(bytes(A.geo.attributes[k]),bytes(B.geo.attributes[k]),k);
        continue;
      }
      let vertices=0,peak=0;
      const lobes=new Set();
      for(let i=0;i<p.count;i++){
        assert.equal(p.getX(i),q.getX(i));
        assert.equal(p.getZ(i),q.getZ(i));
        const y=q.getY(i)-p.getY(i);
        if(Math.abs(y)<1e-7)continue;
        assert.equal(B.geo.attributes.aHair.getY(i),-5,'only the posterior ribbon marker');
        assert.ok(B.geo.attributes.color.getX(i)>0.52,'fixed roots and shoulder are unaffected');
        assert.ok(y>0&&y<0.0371,'bounded local terminal rise');
        lobes.add(B.geo.attributes.color.getY(i)===0?0:(p.getX(i)<0?-1:1));
        peak=Math.max(peak,y);vertices++;
      }
      assert.ok(vertices>40&&peak>0.030);
      assert.equal(lobes.size,3);
    }
  }
});

test('Slick keeps one high crown across the front and back and a taller middle roll', async () => {
  const { G, getHairStyle, getKidShared, HEAD_C, THREE } = await fixture;
  G.settings.quality = 'high';
  for (const lod of ['hero','game']) {
    const skin = getKidShared(lod).skin.getAttribute('position');
    // Use the face, never the edited hair, to register the camera and scale.
    const ears = [-1,1].map(side => {
      const tip = new THREE.Vector3(0,0,0);
      for (let i=0;i<skin.count;i++) {
        if (skin.getY(i)>HEAD_C.y-0.10 && side*skin.getX(i)>side*tip.x) tip.fromBufferAttribute(skin,i);
      }
      return tip;
    });
    const { geo } = getHairStyle({hair:1,hat:0,brows:0},lod);
    const index=geo.index.array, p=geo.getAttribute('position');
    // Three 16-sided cuffs join the upper cap to the rigged leaves. A clipped
    // or flipped connector may be invisible in both silhouette projections.
    const tag=geo.getAttribute('aHair'), across=new Set();
    let connectors=0;
    for(let j=0;j<index.length;j+=3){
      const tri=[index[j],index[j+1],index[j+2]];
      if(!tri.some(i=>tag.getY(i)===-6) || !tri.some(i=>tag.getY(i)===-5)) continue;
      connectors++;
      for(let k=0;k<3;k++){
        const a=tri[k], b=tri[(k+1)%3];
        if(tag.getY(a)===tag.getY(b)) continue;
        const key=a+':'+b;
        assert.ok(!across.has(key), lod+' repeats a directed cuff edge');
        across.add(key);
      }
    }
    assert.equal(connectors,3*16*2,lod+' keeps all mixed connector triangles');
    assert.equal(across.size,2*connectors);
    for(const e of across) assert.ok(across.has(e.split(':').reverse().join(':')),lod+' closes both sides of each cuff edge');
    for (const sign of [1,-1]) {
      const cam=new THREE.PerspectiveCamera(27,1,0.01,30);
      cam.position.set(0,1.22,sign*3.5); cam.lookAt(0,1.16,0); cam.updateMatrixWorld(true);
      const [l,r]=ears.map(v=>v.clone().project(cam));
      const span=Math.abs(l.x-r.x), axis=(l.x+r.x)/2, base=(l.y+r.y)/2;
      assert.ok(span>0.5 && span<0.7, 'two face anchors in view');
      const verts=Array.from({length:p.count},(_,i)=>{
        const q=new THREE.Vector3().fromBufferAttribute(p,i).project(cam);
        return [(q.x-axis)/span,(q.y-base)/span];
      });
      // Intersect the complete indexed mesh with a horizontal scan line.
      // Merge in continuous space: no bounding-box or pixel-rounding gaps.
      const middleWidth=h=>{
        const intervals=[];
        for(let j=0;j<index.length;j+=3){
          const cuts=[];
          for(let k=0;k<3;k++){
            const [x,y]=verts[index[j+k]], [u,v]=verts[index[j+(k+1)%3]];
            if ((y>h)!==(v>h)) cuts.push(x+(h-y)*(u-x)/(v-y));
          }
          if(cuts.length===2) intervals.push([Math.min(...cuts),Math.max(...cuts)]);
        }
        let lo=Infinity, hi=-Infinity;
        for(const [a,b] of intervals.sort((a,b)=>a[0]-b[0])){
          if(a>hi+1e-6){
            if (lo<=0 && hi>=0) break;
            lo=a;
          }
          hi=Math.max(hi,b);
        }
        return lo<=0 && hi>=0 ? hi-lo : 0;
      };
      for(const h of [0.47,0.49,0.50,0.51]){
        const width=middleWidth(h);
        assert.ok(width>0.48 && width<0.77, `${lod} ${sign} crown width ${width} at ${h} ear spans`);
      }
      if(sign>0){
        const peak=Math.max(...verts.map(v=>v[1])), roll=middleWidth(0.60);
        assert.ok(peak>0.625 && peak<0.69, `${lod} forehead peak ${peak}`);
        assert.ok(roll>0.17 && roll<0.37, `${lod} central relief ${roll}`);
      }
    }
  }
});

test('Slick lifts the back plate without folding either lower wedge back through its own tip', async () => {
  const {getHairStyle,G,HEAD_C,THREE}=await fixture;
  G.settings.quality='high';
  for(const lod of ['hero','game']){
    const {geo}=getHairStyle({hair:1,hat:0,brows:0},lod);
    const {position:p,aHair:tag,color}=geo.attributes, index=geo.index.array;
    // Geometry only: don't let changing the underside colour stand in for moving the plate.
    const centre=i=>tag.getY(i)===-5 && color.getY(i)===0;
    const section=depth=>{
      const z=HEAD_C.z-depth, cuts=[];
      for(let j=0;j<index.length;j+=3){
        const tri=[index[j],index[j+1],index[j+2]];
        if(!tri.every(centre))continue;
        for(let k=0;k<3;k++){
          const a=tri[k],b=tri[(k+1)%3];
          if((p.getZ(a)>z)===(p.getZ(b)>z))continue;
          const t=(z-p.getZ(a))/(p.getZ(b)-p.getZ(a));
          cuts.push(p.getY(a)+t*(p.getY(b)-p.getY(a)));
        }
      }
      assert.ok(cuts.length>8,lod+' has real width at depth '+depth);
      return [Math.min(...cuts),Math.max(...cuts)];
    };
    const [base,crest]=section(0.25),[tipLow,tipHigh]=section(0.297);
    assert.ok(base>HEAD_C.y+0.206 && crest<HEAD_C.y+0.320,lod+' holds the middle wedge high above the nape');
    assert.ok(crest-base>0.022 && crest-base<0.075,lod+' has a folded, not cylindrical, section');
    assert.ok(tipHigh>tipLow+0.005 && tipHigh-tipLow<(crest-base)*0.8,lod+' tapers to a still-solid tip');
    // A tall return can still leave sky visible through the shoulder. Use the
    // real indexed shell, and merge continuous projected intervals through
    // the hinge. Test both directions, not just the side with the key light.
    for(const side of [-1,1]){
      const cam=new THREE.PerspectiveCamera(27,1,0.01,30);
      cam.position.set(3.5*side,1.22,0);cam.lookAt(0,1.16,0);cam.updateMatrixWorld(true);
      const points=Array.from({length:p.count},(_,i)=>{
        const v=new THREE.Vector3().fromBufferAttribute(p,i).project(cam);
        return [side*v.x,v.y];
      });
      for(let k=0;k<=18;k++){
        const y=0.334+0.003*k, intervals=[];
        for(let j=0;j<index.length;j+=3){
          const hits=[];
          for(let s=0;s<3;s++){
            const [x0,y0]=points[index[j+s]],[x1,y1]=points[index[j+(s+1)%3]];
            if((y0>y)!==(y1>y))hits.push(x0+(x1-x0)*(y-y0)/(y1-y0));
          }
          if(hits.length===2)intervals.push([Math.min(...hits),Math.max(...hits)]);
        }
        let right=0.125;
        for(const [lo,hi] of intervals.sort((a,b)=>a[0]-b[0])){
          if(lo>right+1e-6)break;
          right=Math.max(right,hi);
        }
        assert.ok(right>=0.235,lod+' continuous side shoulder at '+side+', '+y);
      }
    }
    // Guard the ordering of the last two ring stations independently.
    // The old outer surfaces doubled back before ending, even in bind.
    for(const sign of [-1,1]){
      const verts=Array.from({length:p.count},(_,i)=>i).filter(i=>tag.getY(i)===-5 &&
        color.getY(i)>0.5 && sign*(p.getX(i)-HEAD_C.x)>0 && color.getX(i)>=0.90);
      const endpoint=verts.reduce((a,b)=>p.getZ(a)<p.getZ(b)?a:b);
      assert.ok(color.getX(endpoint)>0.999,lod+' tip is the furthest point');
      const levels=[...new Set(verts.map(i=>color.getX(i)))].sort((a,b)=>a-b);
      assert.ok(levels.length>=2,lod+' has a separately modelled distal span');
      const last=verts.filter(i=>color.getX(i)===1), before=verts.filter(i=>color.getX(i)===levels.at(-2));
      assert.ok(Math.max(...last.map(i=>p.getZ(i)))<Math.min(...before.map(i=>p.getZ(i))),
        lod+' last ring stays entirely beyond the previous one');
    }
  }
});

test('Slick rear blade material is limited to near LODs without a hat rim; no-rim face accessories keep the bare hair', async () => {
  const { getHairStyle } = await fixture;
  for (const hat of [0, 1, 8, 10]) for (const lod of ['hero', 'game', 'far']) {
    const { geo } = getHairStyle({ hair: 1, hat, brows: 0 }, lod);
    const { aHair } = geo.attributes;
    let tagged = 0;
    for (let i = 0; i < aHair.count; i++) {
      if (aHair.getY(i) === -5 && aHair.getZ(i) > 1.25) tagged++;
    }
    assert.equal(tagged > 0, (hat === 0 || hat === 8 || hat === 10) && lod !== 'far', `${hat}/${lod}`);
  }
});

test('Spike side profile rises at the temple, falls behind the ear and joins above the nape', async () => {
  const { G, getHairStyle, HEAD_C } = await fixture;
  G.settings.quality = 'high';
  for (const lod of ['hero', 'game']) {
    const { geo } = getHairStyle({hair:1, hat:0, brows:0}, lod);
    const { position:p, color, aHair:tag } = geo.attributes;
    const indices = [...new Set(geo.index.array)];
    const fan = indices.filter(i => tag.getY(i) === -5);
    const root = fan.filter(i => color.getY(i) < 0.5 && color.getX(i) <= 0.11);
    // A low central graft leaves a rectangular panel under the high rear blade.
    assert.ok(root.length && root.every(i => p.getY(i) > HEAD_C.y + 0.20), lod+' seats the complete cuff above the nape');
    for (const side of [-1, 1]) {
      const onSide = i => side*(p.getX(i)-HEAD_C.x) > 0;
      const blade = indices.filter(i => tag.getY(i) === -4.875 && color.getY(i) > 0.5 && onSide(i));
      const tip = blade.reduce((a,b) => p.getZ(a) < p.getZ(b) ? a : b);
      assert.ok(p.getY(tip) > HEAD_C.y + 0.28 && p.getZ(tip) > HEAD_C.z - 0.135,
        lod+' temple lip turns up rather than extending straight back');
      const outer = fan.filter(i => color.getY(i) > 0.5 && onSide(i));
      const shoulder = outer.filter(i => color.getX(i) > 0.25 && color.getX(i) < 0.43);
      const end = outer.filter(i => color.getX(i) > 0.94);
      const mean = (ids, axis) => ids.reduce((sum,i) => sum + p.getComponent(i,axis), 0) / ids.length;
      assert.ok(mean(shoulder,1) > mean(end,1)+0.05 && mean(shoulder,2) > mean(end,2)+0.10,
        lod+' side leaf descends rearward below the raised blade');
    }
  }
});

test('Spike front keeps a compact rounded lip above the brow at both near tiers', async () => {
  const { getHairStyle, HEAD_C } = await fixture;
  for (const lod of ['hero', 'game']) {
    const { geo } = getHairStyle({hair:1, hat:0, brows:0}, lod);
    const { position:p, aHair:tag, color } = geo.attributes;
    const front = [...new Set(geo.index.array)].filter(i =>
      tag.getY(i) === -4.875 && p.getZ(i) > HEAD_C.z + 0.05);
    const center = front.filter(i => color.getY(i) < 0.5);
    const height = center.map(i => p.getY(i) - HEAD_C.y);
    assert.ok(center.length && Math.min(...height) > 0.115 && Math.max(...height) > 0.31,
      lod + ' lifts the lower lip without flattening the upper roll');
    assert.ok(Math.max(...center.map(i => p.getZ(i))) < HEAD_C.z + 0.16,
      lod + ' retracts the center instead of hanging forward');
    for (const side of [-1, 1]) {
      const wing = front.filter(i => color.getY(i) > 0.5 && side*p.getX(i) > 0);
      assert.ok(wing.length && Math.min(...wing.map(i => p.getY(i))) > HEAD_C.y + 0.11
        && Math.max(...wing.map(i => side*p.getX(i))) > 0.175,
        lod + ' keeps both temple lobes wide and clear of the brow');
    }
  }
});

test('Spike skin fringe follows the rimless hair and resets on changing style', async () => {
  const { applyStyleUniforms, makeCharUniforms } = await fixture;
  const u = makeCharUniforms();
  for (const [hair,hat,lift] of [[1,0,1],[1,1,0],[1,8,1],[7,0,0],[1,10,1],[0,0,0]]) {
    applyStyleUniforms(u,{hair,hat,outfit:0,eyes:0});
    assert.equal(u.uIwSpikeLift.value,lift, 'Spike ' + hair + '/' + hat);
    assert.equal(u.uIwBrowLift.value,hair===7 ? 1 : 0,'Swoop remains independent');
  }
});
