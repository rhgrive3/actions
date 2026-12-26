import test from 'node:test';import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
let THREE,modelSpec,buildWeaponModel;test.before(async()=>{const f=await fixture({extraExports:`export {weaponModelSpec,buildWeaponModel} from './patches/splatoon3/runtime/weapon-models/registry.mjs';`});THREE=f.THREE;modelSpec=f.weaponModelSpec;buildWeaponModel=f.buildWeaponModel;});
const fresh=()=>({kind:'blaster',parts:{}}),geos=d=>[d.body,d.ink,...Object.values(d.parts).map(p=>p.src)];
const palette={"Blaster_LightShort_01": {"#2b2f7a": "#7e352f", "#1d2058": "#4e1d29"}, "Blaster_Precision_01": {"#a9a9a6": "#e9e8e2", "#8a8a87": "#c9c8c2", "#3c3d3f": "#9c9da3", "#e2401f": "#68538e", "#4a3fa0": "#76659b"}};
const bytes=a=>Buffer.from(a.array.buffer,a.array.byteOffset,a.array.byteLength);
function verifyGeometryAndPalette(row,b,d){
 const bg=geos(b),dg=geos(d);assert.equal(dg.length,bg.length);
 let baseBytes=0,candidateBytes=0,baseTriangles=0,candidateTriangles=0,changed=0;
 const names=['body','ink',...Object.keys(b.parts)];
 const colors=Object.entries(palette[row]).map(([x,y])=>[new THREE.Color(x),new THREE.Color(y)]);
 const clash=row==='Blaster_LightShort_01', marks=new THREE.Color('#f5e8ca');
 const print=Array.from(new Float32Array([marks.r,marks.g,marks.b]));
 for(let j=0;j<bg.length;j++){
  const x=bg[j],y=dg[j],n=x.attributes.position.count;
  const addVertices=j===0&&clash?18:0,addIndices=j===0&&clash?36:0;
  assert.deepEqual(Object.keys(y.attributes).sort(),Object.keys(x.attributes).sort());
  for(const name of Object.keys(x.attributes)){
   const a=x.attributes[name],c=y.attributes[name];assert.equal(c.itemSize,a.itemSize);assert.equal(c.normalized,a.normalized);assert.equal(c.array.constructor,a.array.constructor);assert.equal(c.array.length,a.array.length+addVertices*a.itemSize);
   baseBytes+=a.array.byteLength;candidateBytes+=c.array.byteLength;if(name!=='color')assert.deepEqual(bytes(c).subarray(0,a.array.byteLength),bytes(a));
  }
  assert.equal(y.index.itemSize,x.index.itemSize);assert.equal(y.index.array.constructor,x.index.array.constructor);
  assert.equal(y.index.count,x.index.count+addIndices);assert.deepEqual(bytes(y.index).subarray(0,x.index.array.byteLength),bytes(x.index));
  baseBytes+=x.index.array.byteLength;candidateBytes+=y.index.array.byteLength;baseTriangles+=x.index.count/3;candidateTriangles+=y.index.count/3;
  const fixed=j===0||(j>1&&b.parts[names[j]].mat==='body'&&!b.parts[names[j]].hidden),a=x.attributes.color,c=y.attributes.color;
  for(let i=0;i<a.count;i++){
   let expected=[a.getX(i),a.getY(i),a.getZ(i)];
   if(fixed)for(const [from,to]of colors)if(expected.every((v,k)=>Math.abs(v-[from.r,from.g,from.b][k])<1e-6)){
    expected=Array.from(new Float32Array([to.r,to.g,to.b]));changed++;break;
   }
   assert.deepEqual([c.getX(i),c.getY(i),c.getZ(i)],expected,row+'/'+names[j]+'/'+i+' palette');
  }
  if(addVertices){
   // Approved Neo artwork: two side prints and one small forward badge.
   // The opaque geometry is append-only, never part of ink or a moving channel.
   const {position,aMat}=y.attributes, close=(u,v)=>Math.abs(u-v)<1e-6;
   for(let i=n;i<n+18;i++){
    const plane=Math.floor((i-n)/6);
    assert.deepEqual([c.getX(i),c.getY(i),c.getZ(i)],print,'fixed off-white marks');
    assert.equal(aMat.getX(i),6,'print material');
    assert.ok(plane<2?close(position.getX(i),plane===0?-.041:.041):close(position.getZ(i),d.muzzle.z-.0062),'each mark has its reviewed side/front anchor');
   }
   const bounds=[
    [[-.041,.0926,-.0722],[-.041,.1166,-.0506]],
    [[.041,.0926,-.0722],[.041,.1166,-.0506]],
    [[.00062,.1416,d.muzzle.z-.0062],[.01871,.1656,d.muzzle.z-.0062]],
   ];
   for(let plane=0;plane<3;plane++){
    const coords=Array.from({length:6},(_,i)=>[position.getX(n+6*plane+i),position.getY(n+6*plane+i),position.getZ(n+6*plane+i)]);
    for(let axis=0;axis<3;axis++){
     const values=coords.map(p=>p[axis]);assert.ok(close(Math.min(...values),bounds[plane][0][axis])&&close(Math.max(...values),bounds[plane][1][axis]),'print keeps the reviewed local dimensions');
    }
   }
   const faces=[new Set(),new Set(),new Set()],coveredAreas=[0,0,0];
   for(let i=x.index.count;i<y.index.count;i+=3){
    const plane=Math.floor((i-x.index.count)/12),vs=[0,1,2].map(k=>y.index.getX(i+k));
    assert.ok(vs.every(vertex=>vertex>=n+6*plane&&vertex<n+6*(plane+1)),'each mark indexes only its own six added vertices');
    const key=vs.slice().sort((a,b)=>a-b).join(',');
    assert.equal(faces[plane].has(key),false,'printed faces are not repeated');
    faces[plane].add(key);
    const [p,q,r]=vs.map(i=>[position.getX(i),position.getY(i),position.getZ(i)]);
    const [u,v,w]=q.map((p1,k)=>p1-p[k]),[x2,y2,z2]=r.map((p1,k)=>p1-p[k]);
    const area=plane===2?u*y2-v*x2:(plane===0?-1:1)*(v*z2-w*y2);
    assert.ok(area>1e-9,'every print triangle is nondegenerate and faces the reviewed side');
    coveredAreas[plane]+=area;
   }
   // Twice the approved polygon area after side scaling (.8 × .8)
   // or front badge scaling (.67 × .8); reject partial or overlapping prints.
   for(let i=0;i<3;i++)
    assert.ok(Math.abs(coveredAreas[i]-[.00040384,.00040384,.000338216][i])<1e-8,'exact reviewed projected print area');
  }
 }
 assert.ok(changed>0);
 assert.equal(candidateBytes-baseBytes,clash?792:0);assert.equal(candidateTriangles-baseTriangles,clash?12:0);
 return {row,triangles:candidateTriangles,baseGeometryBytes:baseBytes,candidateGeometryBytes:candidateBytes,deltaTriangles:candidateTriangles-baseTriangles,deltaGeometryBytes:candidateBytes-baseBytes,deltaChannels:dg.length-bg.length,changedVertices:changed};
}

const rows=['Blaster_LightShort_01','Blaster_Precision_01'];
function equalGeometry(a,b){assert.equal(geos(a).length,geos(b).length);for(let i=0;i<geos(a).length;i++){const x=geos(a)[i],y=geos(b)[i];assert.deepEqual(Object.keys(x.attributes),Object.keys(y.attributes));for(const k of Object.keys(x.attributes))assert.deepEqual(bytes(x.attributes[k]),bytes(y.attributes[k]));assert.deepEqual(bytes(x.index),bytes(y.index));}}
function contract(d){const r={};for(const [k,v] of Object.entries(d))if(!['body','ink','parts','variantSourceRow','baseModelId'].includes(k))r[k]=v;r.parts=Object.fromEntries(Object.entries(d.parts).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).filter(([x])=>x!=='src'))]));return r;}
for(const row of rows){
 test(row+' keeps full geometry, material channels, ink and exact fixed palette',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId),b=base.build(fresh()),d=spec.build(fresh());assert.equal(spec.sourceRow,row);const registered=buildWeaponModel(row,fresh());assert.equal(registered.modelVariantId,row);assert.equal(registered.modelId,spec.baseId);equalGeometry(d,registered);console.log(JSON.stringify(verifyGeometryAndPalette(row,b,d)));assert.deepEqual(contract(d),contract(b));assert.equal(spec.animate,base.animate);assert.equal(spec.pose,base.pose);assert.equal(spec.sourceModel,base.sourceModel);for(const g of geos(d))for(const a of Object.values(g.attributes))for(const v of a.array)assert.ok(Number.isFinite(v));});
 test(row+' rebuild isolation and native trigger/can channels remain unchanged',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId),before=base.build(fresh());const d=spec.build(fresh());const after=base.build(fresh());equalGeometry(before,after);for(const [name,part]of Object.entries(d.parts)){assert.deepEqual(contract(d).parts[name],contract(before).parts[name]);assert.notEqual(part.src,before.parts[name].src);}const again=spec.build(fresh());equalGeometry(d,again);d.body.attributes.color.setX(0,.123456);equalGeometry(before,after);equalGeometry(again,spec.build(fresh()));assert.equal(spec.animate,undefined,'both bases rely on unchanged shared native animation');assert.equal(spec.pose,undefined);});
 test(row+' rejects wrong color, geometry corruption, missing attributes and a base-only fallback',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId);for(const corrupt of [d=>d.body.attributes.color.setX(0,.123456),d=>d.body.attributes.position.setX(0,123),d=>d.body.deleteAttribute('normal')]){const b=base.build(fresh()),d=spec.build(fresh());corrupt(d);assert.throws(()=>verifyGeometryAndPalette(row,b,d));}
  if(row==='Blaster_LightShort_01')for(const corrupt of [
    (d,n)=>d.body.attributes.color.setX(n,.13),
    (d,n)=>d.body.attributes.position.setX(n,.50),
    (d,n)=>d.body.attributes.position.setY(n,.50),
    (d,n)=>d.body.attributes.aMat.setX(n,0),
    (d,_n,i)=>d.body.index.setX(i,0),
    (d,_n,i)=>d.body.index.setX(i,d.body.index.getX(i+1)),
  ]){const b=base.build(fresh()),d=spec.build(fresh());corrupt(d,b.body.attributes.position.count,b.body.index.count);assert.throws(()=>verifyGeometryAndPalette(row,b,d));}
  assert.throws(()=>verifyGeometryAndPalette(row,base.build(fresh()),base.build(fresh())));});
}