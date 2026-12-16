import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';
import { adaptBobUpperCuff } from '../bob-upper-cuff-adapter.mjs';
import { qualityIdentity, replaceOnce } from '../adapter.mjs';
import { BUILD_ONLY_PATCH_MODULES } from '../../../scripts/lib/inkwave-build-only-modules.mjs';

const path = 'src/game/character-geo.js';
const marker = 'bob-upper-cuff-adapter.mjs';
const bytes = ({array}) => Buffer.from(array.buffer,array.byteOffset,array.byteLength);

test('Bob ventral roll fails closed and stays out of the runtime package', () => {
  assert.ok(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/'+marker));
  assert.match(qualityIdentity()[marker],/^[a-f0-9]{64}$/);
  assert.throws(()=>adaptBobUpperCuff(path,'',replaceOnce),/Bob ventral roll/);
  assert.throws(()=>adaptBobUpperCuff('src/game/character-mats.js','',replaceOnce),/Bob darker lower dye/);
  assert.equal(adaptBobUpperCuff('unrelated','same',replaceOnce),'same');
});

test('Bob cheek fold: exact outer joins, terminal-only edits and outward triangles', async () => {
  const opts = {sourceOnly:true,extraExports:"export {getHairStyle} from './src/game/character-geo.js';"};
  const current = await sourceLoadedActorFixture(opts);
  const control = await sourceLoadedActorFixture({...opts,transform(rel,raw) {
    const source = adaptBuildSource(rel,raw);
    if (rel!==path) return source;
    const ring='if (Math.abs(az)<1.4 && (u===1 || (u>0.82 && D.lod==="hero")))';
    const pole='if (Math.abs(az)<1.4) {end.y';
    for (const s of [ring,pole]) assert.equal(source.split(s).length,2);
    return source.replace(ring,'if (false)').replace(pole,'if (false) {end.y');
  }});
  const point=(p,i)=>new current.THREE.Vector3().fromBufferAttribute(p,i);
  const normal=(p,[a,b,c])=>point(p,b).sub(point(p,a)).cross(point(p,c).sub(point(p,a))).normalize();
  for(const [hair,hat,lod] of [[3,0,'hero'],[3,0,'game'],[3,0,'far'],[3,1,'hero'],[3,2,'game'],[2,0,'hero'],[4,0,'hero']]){
    const [a,b]=[current,control].map(f=>f.getHairStyle({hair,hat,brows:0},lod).geo);
    assert.deepEqual(bytes(a.index),bytes(b.index));
    assert.deepEqual(bytes(a.attributes.color),bytes(b.attributes.color));
    const p=a.attributes.position,q=b.attributes.position,c=a.attributes.color;
    if(hair!==3||hat||lod==='far'){
      assert.deepEqual(bytes(p),bytes(q));
      continue;
    }
    const moved=new Set(),sides=[0,0];
    for(let i=0;i<p.count;i++){
      const delta=point(p,i).sub(point(q,i));
      if(delta.lengthSq()===0)continue;
      assert.ok(c.getX(i)>=3.49&&c.getZ(i)===2&&c.getY(i)<.10,'only anterior terminal rings');
      if(lod==='game')assert.equal(c.getY(i),0,'coarse transition must not move during a jump');
      assert.ok(delta.y<0&&delta.y>=-.016&&delta.x*q.getX(i)<0,'turn downward and inward');
      assert.ok(p.getY(i)>1.076,'bounded terminal height');
      sides[Number(p.getX(i)>0)]++;
      moved.add(i);
    }
    assert.deepEqual(sides,lod==='game'?[20,20]:[51,51]);
    let count=0;
    for(let j=0;j<a.index.count;j+=3){
      const tri=Array.from(a.index.array.subarray(j,j+3));
      if(!tri.some(i=>moved.has(i)))continue;
      assert.ok(normal(p,tri).dot(normal(q,tri))>0.1,'lower fold cannot invert or collapse a face');
      count++;
    }
    assert.equal(count,lod==='game'?108:240);
  }
});

test('bare Bob: both lower ear returns rise continuously into the nape at close LODs', async () => {
  const {getHairStyle} = await sourceLoadedActorFixture({
    sourceOnly:true, extraExports:"export {getHairStyle} from './src/game/character-geo.js';",
  });
  for (const lod of ['game','hero']) {
    const {attributes:{position:p,color:c},index} = getHairStyle({hair:3,hat:0,brows:0},lod).geo;
    for (const side of [-1,1]) {
      // Intersect the actual cuff triangles with vertical planes every 2mm.
      // Measuring just the six pole positions misses a V-shaped split between cuffs.
      const lower = Array(47).fill(Infinity); // 54..146mm behind the head origin
      const cuff = i => side*p.getX(i)>0 && c.getX(i)>3.30 && c.getX(i)<3.70 && c.getZ(i)>=2;
      for (let i=0; i<index.count; i+=3) {
        const tri = [index.getX(i),index.getX(i+1),index.getX(i+2)];
        if (!tri.every(cuff)) continue;
        for (let k=0; k<3; k++) {
          const a=tri[k], b=tri[(k+1)%3], za=p.getZ(a), zb=p.getZ(b);
          if (za===zb) continue;
          for (let j=0; j<lower.length; j++) {
            const t=(-(54+2*j)/1000-za)/(zb-za);
            if (t>=0 && t<=1) lower[j]=Math.min(lower[j],p.getY(a)+(p.getY(b)-p.getY(a))*t);
          }
        }
      }
      assert.ok(lower.every(Number.isFinite), lod+' continuous ear-to-nape coverage');
      assert.ok(lower.at(-1)-lower[0]>0.016, lod+' nape sits above the outer lobe');
      let high=lower[0];
      for (const y of lower) {
        high=Math.max(high,y);
        assert.ok(high-y<0.003, lod+' second tip does not hook down behind the ear');
      }
    }
  }
});

test('bare Bob: cheek meridians descend without a hard shoulder fold', async () => {
  const {getHairStyle} = await sourceLoadedActorFixture({
    sourceOnly:true, extraExports:"export {getHairStyle} from './src/game/character-geo.js';",
  });
  for(const lod of ['game','hero']){
    const {attributes:{position:p,color:c}} = getHairStyle({hair:3,hat:0,brows:0},lod).geo;
    for (const side of [-1,1]){
      // The green channel marks the longitudinal ring. Collect the
      // connected cheek grid without assuming fixed vertex offsets.
      const rings=[];
      for(let i=0;i<p.count;i++){
        if(side*p.getX(i)<=0 || c.getX(i)<3.47 || c.getZ(i)!==2)continue;
        if (!rings.length || c.getY(i)!==c.getY(rings.at(-1)[0])) rings.push([]);
        rings.at(-1).push(i);
      }
      // Check the taper from both sides, not just a frontal width. A
      // pinched tip loses the curved return; excessive breadth flattens it.
      for (const degrees of [30,40,50]) {
        const angle=degrees*Math.PI/180;
        const [belly, shoulder, tip]=rings.slice(-3).map(ring=>{
          const x=ring.map(i=>side*p.getX(i)*Math.cos(angle)-p.getZ(i)*Math.sin(angle));
          return Math.max(...x)-Math.min(...x);
        });
        assert.ok(shoulder>0.62*belly && shoulder<0.83*belly,lod+' rounded cheek shoulder');
        assert.ok(tip>0.35*belly && tip<0.48*belly,lod+' tapered cheek tip');
      }
      const [, ,upper,middle,lower] = rings;
      assert.ok(upper && upper.length===middle.length && middle.length===lower.length);
      let count=0;
      for(let j=1; j<(upper.length-1)/2; j++){
        const a=upper[j], b=middle[j], d=lower[j];
        if (p.getY(a)>1.240) continue; // lower cheek only, not the high temple
        const channels=['getX','getY','getZ'];
        const u=channels.map(k=>p[k](b)-p[k](a)), v=channels.map(k=>p[k](d)-p[k](b));
        assert.ok(u[1]<0 && v[1]<0, lod+' cheek doubles back');
        const dot=u.reduce((s,x,k)=>s+x*v[k],0);
        assert.ok(dot>0.97*Math.hypot(...u)*Math.hypot(...v),lod+' abrupt shoulder turn');
        count++;
      }
      assert.ok(count>=4, lod+' insufficient exposed cheek meridians');
    }
  }
});

test('bare Bob: the rolled cheek lining moves a real inner surface, never the fringe or root', async () => {
  const opts={sourceOnly:true,extraExports:"export {getHairStyle} from './src/game/character-geo.js';"};
  const current=await sourceLoadedActorFixture(opts);
  const flat=await sourceLoadedActorFixture({...opts,transform(rel,raw){
    const source=adaptBuildSource(rel,raw);
    if(rel!==path)return source;
    const ridge=/const ridge = [^;]*innerArc[^;]*;/g;
    assert.equal(source.match(ridge)?.length,1);
    return source.replace(ridge,'const ridge = 0;');
  }});
  const at=(p,i)=>new current.THREE.Vector3().fromBufferAttribute(p,i);
  const cross=(p,[a,b,c])=>at(p,b).sub(at(p,a)).cross(at(p,c).sub(at(p,a)));
  for(const lod of ['hero','game']){
    const [currentGeo,flatGeo]=[current,flat].map(f=>f.getHairStyle({hair:3,hat:0,brows:0},lod).geo);
    const {position:p,normal:n,color:c}=currentGeo.attributes, base=flatGeo.attributes;
    assert.deepEqual(bytes(currentGeo.index),bytes(flatGeo.index));
    const moved=new Set(), extent=[0,0];
    for(let i=0;i<p.count;i++){
      if(c.getX(i)===3)assert.ok(at(n,i).equals(at(base.normal,i)),'unchanged crown normal');
      const d=at(p,i).sub(at(base.position,i));
      if(!d.lengthSq()) continue;
      assert.ok(c.getX(i)>=3.49 && c.getZ(i)===2 && p.getY(i)<1.15,'cheek tips only');
      assert.ok(d.z>0 && d.x*p.getX(i)>0 && d.y===0,'lining rolls forward, away from the face');
      const side=Number(p.getX(i)>0);
      if(c.getX(i)>3.5)extent[side]=Math.max(extent[side],d.z);
      moved.add(i);
    }
    assert.ok(extent.every(z=>z>0.002 && z<0.01),lod+' both inner walls have depth');
    const ix=currentGeo.index.array;
    for(let i=0;i<ix.length;i+=3){
      const tri=ix.subarray(i,i+3);
      if(!tri.some(v=>moved.has(v)))continue;
      const a=cross(p,tri), b=cross(base.position,tri);
      assert.ok(a.length()>0.55*b.length() && a.normalize().dot(b.normalize())>0.7,lod+' no folded triangles');
    }
  }
});

test('bare Bob: the rear bevel keeps welded triangles outward at both close LODs', async () => {
  const opts={sourceOnly:true,extraExports:"export {getHairStyle} from './src/game/character-geo.js';"};
  const current=await sourceLoadedActorFixture(opts);
  const unshaped=await sourceLoadedActorFixture({...opts,transform(rel,raw){
    const source=adaptBuildSource(rel,raw);
    if(rel!==path)return source;
    const bevel='if(!blend) return p;', tuck='vv.x+=side*0.0125*tuck;';
    for(const anchor of [bevel,tuck])assert.equal(source.split(anchor).length,2);
    return source.replace(bevel,'return p;').replace(tuck,'vv.x+=0*tuck;');
  }});
  const at=(attr,i)=>new current.THREE.Vector3().fromBufferAttribute(attr,i);
  const outward=(p,[a,b,c])=>at(p,b).sub(at(p,a)).cross(at(p,c).sub(at(p,a)));
  for(const lod of ['hero','game']){
    const st={hair:3,hat:0,brows:0};
    const [a,b]=[current,unshaped].map(f=>f.getHairStyle(st,lod).geo);
    assert.deepEqual(bytes(a.index),bytes(b.index));
    assert.deepEqual(bytes(a.attributes.color),bytes(b.attributes.color));
    const p=a.attributes.position,q=b.attributes.position;
    const moved=new Set(),bevelPeak=[0,0],tuckPeak=[0,0];
    for(let i=0;i<p.count;i++){
      const d=at(p,i).sub(at(q,i));
      if(!d.lengthSq())continue;
      assert.ok(q.getZ(i)<0.006 && q.getY(i)<1.19 && d.y===0 && d.length()<0.012,'only the lower rear moves');
      const side=Number(p.getX(i)>0);
      bevelPeak[side]=Math.max(bevelPeak[side],d.z);
      tuckPeak[side]=Math.max(tuckPeak[side],Math.abs(d.x));
      moved.add(i);
    }
    assert.ok(bevelPeak.every(z=>z>=0.005) && tuckPeak.every(x=>x>=0.005),'both sides are bevelled and tucked');
    let checked=0;
    const ids=a.index.array;
    for(let i=0;i<ids.length;i+=3){
      const tri=ids.subarray(i,i+3);
      if(!tri.some(v=>moved.has(v)))continue;
      const n=outward(p,tri),o=outward(q,tri),oldArea=o.length();
      if(oldArea<1e-9)continue;
      assert.ok(n.length()>=0.30*oldArea,'the fairing does not collapse a triangle');
      assert.ok(n.normalize().dot(o.normalize())>0.60,'the fairing does not fold a triangle');
      checked++;
    }
    assert.ok(checked>300,lod+' checks the actual bevel and tuck surface');
  }
});

test('bare Bob: the cheek bulb is rounded in profile and at the oblique return', async () => {
  const {getHairStyle} = await sourceLoadedActorFixture({
    sourceOnly:true, extraExports:"export {getHairStyle} from './src/game/character-geo.js';",
  });
  for (const lod of ['hero','game']) {
    const {attributes:{position:p,color:c},index}=getHairStyle({hair:3,hat:0,brows:0},lod).geo;
    for (const side of [-1,1]) {
      // Intersect the projected triangle edges rather than the convex hull:
      // the latter hides inward notches at the cheek-to-tip transition.
      const cheek=i=>p.getX(i)*side>0 && c.getX(i)>3.47 && c.getZ(i)===2;
      const edges=[];
      for(let i=0;i<index.count;i+=3){
        const a=index.getX(i), b=index.getX(i+1), d=index.getX(i+2);
        if(cheek(a) && cheek(b) && cheek(d)) edges.push([a,b],[b,d],[d,a]);
      }
      assert.ok(edges.length>0, lod+' cheek mesh missing on side '+side);
      for(const degrees of [0,65,90,112,145]){
        const label=lod+' cheek '+side+' at '+degrees+' degrees';
        // Cast from inside the bulb, mirroring the lateral offset on each side.
        const yaw=degrees*Math.PI/180;
        const project=i=>[(side*p.getX(i)-0.154)*Math.cos(yaw)-(p.getZ(i)-0.104)*Math.sin(yaw),1.138-p.getY(i)];
        const lines=edges.map(([a,b])=>[project(a),project(b)]);
        const rim=[];
        // Ray-cast the actual section at ten-degree increments, not just the
        // closing pole. A folded strip can have a perfectly centred pole.
        for(let angle=-100;angle<=100;angle+=10){
          const dx=Math.sin(angle*Math.PI/180),dy=Math.cos(angle*Math.PI/180);
          let r=0;
          for(const [[x,y],[X,Y]] of lines){
            const vx=X-x,vy=Y-y,den=dx*vy-dy*vx;
            if(Math.abs(den)<1e-12) continue;
            const t=(dy*x-dx*y)/den;
            if(t>=0 && t<=1) r=Math.max(r,(x*vy-y*vx)/den);
          }
          assert.ok(r>0 && Number.isFinite(r), label+' missing rim at '+angle);
          rim.push([r*dx,r*dy]);
        }
        const turns=[];
        for(let k=1;k+1<rim.length;k++){
          const [[a,b],[x,y],[c,d]]=rim.slice(k-1,k+2);
          turns.push(Math.atan2((y-b)*(c-x)-(x-a)*(d-y),(x-a)*(c-x)+(y-b)*(d-y))*180/Math.PI);
        }
        // A nearly straight edge can briefly turn back by a few degrees at
        // the shoulder; large reversals or a sharp corner indicate a fold.
        // The projected front and rear are narrower than the side profile.
        const profile=degrees>=65 && degrees<=112;
        const min=Math.min(...turns), max=Math.max(...turns);
        assert.ok(min>=-6 && max<=(profile?25:35), label+' rim turns '+min+'..'+max);
        assert.ok(rim[10][1]>0.050 && rim[10][1]<0.062, label+' tip depth '+rim[10][1]);
      }
    }
  }
});
