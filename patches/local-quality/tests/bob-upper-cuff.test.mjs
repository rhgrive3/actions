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
  for (const file of [path,'src/game/character-mats.js'])
    assert.throws(()=>adaptBobUpperCuff(file,'',replaceOnce),/Bob ventral/);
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
