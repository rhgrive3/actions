import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const GEO = 'src/game/character-geo.js';
const bytes = ({array}) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);

test('Bob has six closed terminal parts joined along the scalp arc, while hats and far remain unchanged', async () => {
  const extraExports = "export {getHairStyle} from './src/game/character-geo.js';";
  const next = await sourceLoadedActorFixture({ extraExports, sourceOnly: true, transform: adaptBuildSource });
  const prior = await sourceLoadedActorFixture({
    extraExports, sourceOnly: true,
    transform(rel, raw) {
      const s = adaptBuildSource(rel, raw);
      if (rel !== GEO) return s;
      // Each counterfactual anchor must match exactly once, so neither Bob path can
      // silently drop out of the comparison when an anchor changes.
      const haircut = /const iwBobHaircut = bob[^;]+;/g, profile = /const iwBobProfile = bob[^;]+;/g;
      assert.equal(s.match(haircut)?.length, 1, 'one Bob haircut gate');
      assert.equal(s.match(profile)?.length, 1, 'one Bob profile gate');
      return s.replace(haircut, 'const iwBobHaircut = false;').replace(profile, 'const iwBobProfile = false;');
    },
  });
  for (const [hat, lod] of [[0,'hero'],[0,'game'],[0,'far'],[1,'hero'],[1,'game']]) {
    const style = { hair: 3, hat, brows: 0 };
    const [a,b] = [next,prior].map(x => x.getHairStyle(style,lod).geo);
    const {position:p, normal:n, color:c} = a.attributes;
    const isCuff = i => c.getX(i) > 3.30 && c.getX(i) < 3.7 && c.getZ(i) >= 2 && c.getZ(i) < 2.65;
    if (hat || lod === 'far') {
      assert.deepEqual(bytes(p),bytes(b.attributes.position),'hat/low silhouette stays unchanged');
      assert.deepEqual(bytes(a.index),bytes(b.index),'hat/low triangles stay unchanged');
      continue;
    }
    const inkUV = Array.from({ length:p.count }, (_,i) => i).filter(i => isCuff(i) && c.getZ(i) > 2);
    assert.ok(inkUV.length > 70 && Math.max(...inkUV.map(i => c.getZ(i))) > 2.60,
      'rear cuff has a material-only circumferential phase, including both UV seam vertices');
    assert.ok(inkUV.every(i => p.getZ(i) < 0.04 && c.getX(i) > 3.43),
      'the extant brow, cheek coating and inner nape do not reserve new material coordinates');
    const key = i => [p.getX(i),p.getY(i),p.getZ(i)].map(v=>v.toFixed(6)).join('/');
    const shell = new Map();
    const neighbors = new Map();
    for (let i = 0; i < p.count; i++) {
      if (isCuff(i)) neighbors.set(i,[]);
      else if (c.getX(i) === 3 && c.getZ(i) === 2) shell.set(key(i),i);
    }
    for (let i = 0; i < a.index.count; i+=3) {
      const tri=[a.index.getX(i),a.index.getX(i+1),a.index.getX(i+2)];
      if (!tri.every(isCuff)) continue;
      for (let j=0;j<3;j++) for(let k=j+1;k<3;k++) {
        neighbors.get(tri[j]).push(tri[k]); neighbors.get(tri[k]).push(tri[j]);
      }
    }
    const seen = new Set(), terms = [];
    for (const i of neighbors.keys()) {
      if (seen.has(i)) continue;
      const q=[i]; seen.add(i);
      for(let j=0;j<q.length;j++) for(const nb of neighbors.get(q[j])) {
        if(!seen.has(nb)) { seen.add(nb); q.push(nb); }
      }
      let seam=0;
      for(const k of q){
        if(c.getY(k)!==1) continue;
        const m=shell.get(key(k));
        if(m===undefined) continue;
        assert.ok(Math.hypot(n.getX(k)-n.getX(m),n.getY(k)-n.getY(m),n.getZ(k)-n.getZ(m)) < 1e-5,
          'surface continuity through the matched cap normal');
        seam++;
      }
      assert.ok(seam>=4, 'a cuff reuses the visible cap arc, rather than floating near it');
      const low = q.reduce((a,b)=>p.getY(a)<p.getY(b)?a:b);
      terms.push([p.getX(low),p.getY(low),p.getZ(low)]);
    }
    assert.equal(terms.length,6, 'one cheek, outer rear and inner rear tip on each side');
    for(const side of [-1,1]){
      const [inner,outer,cheek]=terms.filter(t=>t[0]*side>0).sort((a,b)=>a[2]-b[2]);
      assert.ok(Math.abs(inner[0])<0.11 && Math.abs(outer[0])>0.14 && Math.abs(cheek[0])>0.13);
      assert.ok(outer[2]-inner[2]>0.09 && cheek[2]-outer[2]>0.13);
      // Neutral archival tips have almost level bottoms; only the cheek
      // consistently extends lower. Perspective changes which of the rear
      // tips looks lower, so don’t assert their ordering from one crop.
      const ends=[inner[1],outer[1],cheek[1]];
      assert.ok(Math.max(...ends)-Math.min(...ends)<0.034, `comparable lengths ${ends}`);
      assert.ok(cheek[1]<=Math.min(inner[1],outer[1])+0.008, `longer cheek ${ends}`);
    }
  }
});

test('Bob stays in front of the raised eyelid and covers the nape cutout', async () => {
  let seed = 0x51a7c0de;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const { THREE, Character } = await sourceLoadedActorFixture({ random, transform: adaptBuildSource });
  const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 100);
  camera.position.set(1.15, 1.28, 1.5);
  camera.lookAt(0, 1.10, 0);
  camera.updateMatrixWorld(true);
  const character = new Character({
    name:'Hair review', color:'#6b93f4', weapon:'shooter',
    style:{hair:3, skin:3, outfit:7, eyes:5, hat:0, brows:0},
  });
  try {
    character.setLod('hero');
    for (let i=0;i<5;i++) character.update(1/60,{grounded:true,ink:1,form:'kid',weapon:'shooter'});
    character.root.updateMatrixWorld(true);
    character.skeleton.update();
    const ray = new THREE.Raycaster();
    for (const [x,y] of [[321,297],[323,299]]) {
      ray.setFromCamera(new THREE.Vector2(2*x/640-1,1-2*y/640),camera);
      const hits=ray.intersectObject(character.root,true).filter(({object})=>object.visible&&object.parent.visible);
      assert.equal(hits[0]?.object.name, 'kid:hair:hero', `visible hair at ${x},${y}`);
    }
    // The skin mesh drops nape quads under the hairline for all hair styles. A
    // raised valley with no lower return exposes the clipped scalp in rear view.
    for (const x of [-0.016, -0.008, 0, 0.008, 0.016]) {
      for (const y of [0.999, 1.008, 1.017, 1.026, 1.035, 1.044]) {
        ray.set(new THREE.Vector3(x, y, -1), new THREE.Vector3(0, 0, 1));
        const [hit] = ray.intersectObject(character.root, true).filter(({object}) =>
          object.visible && object.parent.visible && /^kid:(hair|skin):hero$/.test(object.name));
        assert.ok(hit && hit.point.z < -0.08, `closed nape at ${x},${y}`);
      }
    }
  } finally { character.dispose(); }
});

test('Bob rear/cheek outer cuffs gain breadth without inverting faces or reshaping the hidden inner cuffs', async () => {
  const extraExports = "export {getHairStyle} from './src/game/character-geo.js';";
  const edits = [
    ['Math.min(trim, hairline(a) + 0.088) + 0.068 * sstep(2.95,3.13,a)', 'Math.min(trim, hairline(a) + 0.088)'],
    ['x:0.161, y:-0.116, z:0.108, radius:0.0432, flatten:0.80', 'x:0.159, y:-0.105, z:0.119, radius:0.038, flatten:0.74'],
    ['x:0.176, y:-0.110, z:-0.068, radius:0.0405, flatten:0.84', 'x:0.172, y:-0.096, z:-0.071, radius:0.036, flatten:0.79'],
    ['        const exposedCuff = Math.abs(az) < 2.35;\n', ''],
    ['exposedCuff ? 0.59 : 0.60', '0.60'],
    ['exposedCuff ? 0.70 : 0.69,exposedCuff ? 1.066 : 1.049', '0.69,1.049'],
    ['axis,Math.abs(az)<2.35 ? 0.006 : 0.010', 'axis,0.010'],
  ];
  const sourceOnly = true;
  const [curr, prior] = await Promise.all([
    sourceLoadedActorFixture({ extraExports, sourceOnly }),
    sourceLoadedActorFixture({ extraExports, sourceOnly, transform(rel, raw) {
      let s = adaptBuildSource(rel, raw);
      if (rel !== GEO) return s;
      for (const [from,to] of edits) {
        assert.equal(s.split(from).length,2, 'counterfactual matches exactly one owner hunk');
        s = s.replace(from,to);
      }
      return s;
    } }),
  ]);
  const xyz=(p,i)=>[p.getX(i),p.getY(i),p.getZ(i)];
  const normal=(p,[i,j,k])=>{
    const a=xyz(p,i), b=xyz(p,j).map((q,n)=>q-a[n]), c=xyz(p,k).map((q,n)=>q-a[n]);
    return [b[1]*c[2]-b[2]*c[1],b[2]*c[0]-b[0]*c[2],b[0]*c[1]-b[1]*c[0]];
  };
  for (const lod of ['hero','game','far']) {
    const style={hair:3,hat:0,brows:0};
    const [a,b] = [curr,prior].map(x=>x.getHairStyle(style,lod).geo);
    assert.deepEqual(bytes(a.index),bytes(b.index),lod+' topology is unchanged');
    const {position:p,color:c}=a.attributes, q=b.attributes.position;
    if (lod==='far') {
      assert.deepEqual(bytes(p),bytes(q),'far geometry stays exactly as before');
      continue;
    }
    const isCuff=i=>c.getX(i)>3.31 && c.getX(i)<3.69 && c.getZ(i)>=2;
    let compared=0, shifted=0, internal=0;
    for(let i=0;i<p.count;i++)if(isCuff(i)) {
      if (Math.abs(c.getX(i)-3.35)<1e-4) {
        assert.deepEqual(xyz(p,i),xyz(q,i),'inner cuff shape stays exact at its welded shell');
        internal++;
      } else if (Math.hypot(...xyz(p,i).map((x,k)=>x-xyz(q,i)[k]))>0.002) shifted++;
    }
    for(let i=0;i<a.index.count;i+=3) {
      const ids=[a.index.getX(i),a.index.getX(i+1),a.index.getX(i+2)];
      if(!ids.every(isCuff))continue;
      const n=normal(p,ids), old=normal(q,ids);
      if(Math.min(Math.hypot(...n),Math.hypot(...old))<1e-11)continue;
      assert.ok(n.reduce((v,t,j)=>v+t*old[j],0)>0,lod+' cuff face winding may not flip');
      compared++;
    }
    assert.ok(compared>500 && shifted>75 && internal>100,'checks all six actual cuff surfaces, not only selected screenshots');
  }
});

test('Bob posterior lower return widens both cuffs while preserving welded roots and other details', async () => {
  const extraExports="export {getHairStyle} from './src/game/character-geo.js';";
  const sourceOnly=true;
  const [candidate,control] = await Promise.all([
    sourceLoadedActorFixture({extraExports,sourceOnly}),
    sourceLoadedActorFixture({extraExports,sourceOnly,transform(rel,raw) {
      let source=adaptBuildSource(rel,raw);
      if(rel!==GEO)return source;
      // Construct the B10 shape by switching off the B11 posterior envelope only.
      const guard='const rearOuter = Math.abs(az)>1.4 && Math.abs(az)<2.35;';
      assert.equal(source.split(guard).length,2,'exactly one posterior cuff owner');
      return source.replace(guard,'const rearOuter = false;');
    }}),
  ]);
  const xyz=(p,i)=>[p.getX(i),p.getY(i),p.getZ(i)];
  const normal=(p,[a,b,c])=>{
    const o=xyz(p,a),u=xyz(p,b).map((q,k)=>q-o[k]),v=xyz(p,c).map((q,k)=>q-o[k]);
    return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  };
  for(const [hair,hat,lod] of [[3,0,'hero'],[3,0,'game'],[3,0,'far'],[3,1,'hero'],[3,2,'game'],[2,0,'hero'],[4,0,'hero'],[6,0,'game']]){
    const [a,b]=[candidate,control].map(f=>f.getHairStyle({hair,hat,brows:0},lod).geo);
    assert.deepEqual(bytes(a.index),bytes(b.index),'old cuff connectivity and triangle budget are exact');
    assert.deepEqual(bytes(a.attributes.color),bytes(b.attributes.color),'material markers and paint phase are exact');
    const p=a.attributes.position,q=b.attributes.position,colors=a.attributes.color;
    if(hair!==3||hat!==0||lod==='far'){
      assert.deepEqual(bytes(p),bytes(q),'not applied to hats, far or neighboring hairstyles');continue;
    }
    const moved=new Set(),minDown=[0,0],peaks=[0,0];
    for(let i=0;i<p.count;i++){
      const ap=xyz(p,i),bp=xyz(q,i),delta=ap.map((x,j)=>x-bp[j]),d=Math.hypot(...delta);
      if(d===0)continue;
      assert.ok(colors.getX(i)>3.43&&colors.getZ(i)>2.12&&colors.getY(i)<.52,'no welded roots, cap or anterior digits may move');
      const side=Number(ap[0]>0);minDown[side]=Math.min(minDown[side],delta[1]);peaks[side]=Math.max(peaks[side],d);
      moved.add(i);
    }
    assert.ok(moved.size>90);
    assert.ok(minDown.every(y=>y>=-.015&&y<-.010),'both posterior endpoints extend by the same bounded amount');
    assert.ok(peaks.every(d=>d>=.012&&d<=.016),'posterior patch remains confined to the validated envelope');
    let faces=0;
    for(let i=0;i<a.index.count;i+=3){
      const ids=[a.index.getX(i),a.index.getX(i+1),a.index.getX(i+2)];
      if(!ids.some(j=>moved.has(j)))continue;
      const n=normal(p,ids),old=normal(q,ids),m=Math.hypot(...n)*Math.hypot(...old);
      if(m<=1e-16)continue;
      assert.ok(n.reduce((s,x,j)=>s+x*old[j],0)/m>=.70,'vertices remain between coherent outward faces, with no inversion');
      faces++;
    }
    assert.ok(faces>200,'compare the actual rolled lower surface');
  }
});
