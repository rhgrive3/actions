import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
const f=await fixture({fullRuntime:true,productionComposition:true,includeCharacter:true,extraExports:
  "export {weaponModelSpec} from './patches/splatoon3/runtime/weapon-models/registry.mjs';"});
const {THREE:T}=f, v=(x,y,z)=>new T.Vector3(x,y,z);
const RGB=hex=>new T.Color(hex).toArray(),near=(a,b)=>Math.abs(a-b)<2e-6;
function triangles(g,hex){
  const a=g.attributes,c=RGB(hex),p=a.position,ix=g.index.array,result=[];
  for(let j=0;j<ix.length;j+=3) {
    const i=ix[j],rgb=a.color;
    if([rgb.getX(i),rgb.getY(i),rgb.getZ(i)].every((n,k)=>near(n,c[k]))) result.push([i,ix[j+1],ix[j+2]].map(k=>v(p.getX(k),p.getY(k),p.getZ(k))));
  }
  return result;
}
function height(faces,x,z){
  const ray=new T.Ray(v(x,1,z),v(0,-1,0)),p=v();let h=-Infinity;
  for(const [a,b,c] of faces) if(ray.intersectTriangle(a,b,c,false,p))h=Math.max(h,p.y);
  return h;
}
for(const id of ['s3-slosher-bathtub','s3-slosher-bathtub-01']) test(id+' open bowl, native tangibles and moving ink inside enamel',()=>{
  const nativeMuzzle=v(0,.112,.178),nativeGrip={},d=f.weaponModelSpec(id).build({parts:{},muzzle:nativeMuzzle,gripR:nativeGrip});
  const bowl=triangles(d.body,'#e7e6de'),lip=triangles(d.body,'#f3f1e8');
  const left=height(lip,-.09,.178),floor=height(bowl,.005,.16);
  assert.ok(left>.06&&floor<-.043&&left-floor>.1,'over 100 mm of real, open enamel recess');
  assert.equal(height(lip,.005,.16),-Infinity,'no horizontal ceramic cap in the mouth');
  assert.equal(d.muzzle,nativeMuzzle);assert.equal(d.gripR,nativeGrip);
  assert.deepEqual(Array.from(d.parts.surface.pivot.toArray()),[0,.066,.183]);
  const surface=d.parts.surface.src.attributes.position,pivot=d.parts.surface.pivot;
  // The shipped family overlay permits +/-0.28 rad of tilt and 12 mm of draw-down.
  // Cast against actual authored enamel, not a surrogate bounding box: every
  // tested meniscus vertex must stay over the interior and in front of it.
  for(const rx of [-.28,0,.28])for(const rz of [-.28,0,.28])for(const drop of [0,.012]) {
    const e=new T.Euler(rx,0,rz);
    for(let i=0;i<surface.count;i++) {
      const p=v().fromBufferAttribute(surface,i).sub(pivot).applyEuler(e).add(pivot);
      p.y-=drop;
      const wall=height(bowl,p.x,p.z);assert.ok(Number.isFinite(wall)&&p.y>wall-.001,'meniscus cannot pass through ceramic');
    }
  }
  const staticTop=Math.max(...Array.from(d.ink.attributes.position.array).filter((_,i)=>i%3===1));
  let minSurface=Infinity,maxSurface=-Infinity;
  for(let i=0;i<surface.count;i++){minSurface=Math.min(minSurface,surface.getY(i));maxSurface=Math.max(maxSurface,surface.getY(i));}
  assert.ok(staticTop>=minSurface&&staticTop<=maxSurface+.004,'static charge meets the animated free surface at rest');
  const tris=[d.body,d.ink,d.parts.surface.src].reduce((sum,g)=>sum+g.index.count/3,0);
  assert.ok(tris<7500,'single merged body, bounded tessellation'); assert.equal(d.body.groups.length,0);
});
