import test from 'node:test';import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
let THREE,M,modelSpec,buildWeaponModel;test.before(async()=>{const f=await fixture({extraExports:`export {weaponModelSpec,buildWeaponModel} from './patches/splatoon3/runtime/weapon-models/registry.mjs';export {M} from './patches/splatoon3/runtime/weapon-models/kit.mjs';`});THREE=f.THREE;M=f.M;modelSpec=f.weaponModelSpec;buildWeaponModel=f.buildWeaponModel;});
const fresh=()=>({kind:'blaster',parts:{}}),geos=d=>[d.body,d.ink,...Object.values(d.parts).map(p=>p.src)];
const palette={"Blaster_LightShort_01": {"#2b2f7a": "#7e352f", "#1d2058": "#4e1d29"}, "Blaster_Precision_01": {"#a9a9a6": "#e9e8e2", "#8a8a87": "#c9c8c2", "#3c3d3f": "#9c9da3", "#e2401f": "#68538e", "#4a3fa0": "#76659b"}};
// 3 six-point badges.
const marks={Blaster_LightShort_01:{vertices:18,triangles:12,colors:['#f5e8ca']}};
const bytes=a=>Buffer.from(a.array.buffer,a.array.byteOffset,a.array.byteLength);
// #2365 appends opaque printed sidemarks after the untouched base body. Check
// that suffix on its own, then hand back the base part for the exact comparison.
function withoutMarks(row,base,body){
 const mark=marks[row];if(!mark)return body;
 const n=base.attributes.position.count,ni=base.index.count,g=new THREE.BufferGeometry();
 assert.equal(body.attributes.position.count-n,mark.vertices,row+' mark vertices');assert.equal((body.index.count-ni)/3,mark.triangles,row+' mark triangles');
 const allowed=mark.colors.map(c=>new THREE.Color(c)),used=new Set(),{aMat,color}=body.attributes;
 for(let i=n;i<n+mark.vertices;i++){
  assert.equal(aMat.getX(i),M.print,row+' mark material');
  const at=allowed.findIndex(c=>[c.r,c.g,c.b].every((v,k)=>Math.abs(v-color.getComponent(i,k))<1e-6));assert.ok(at>=0,row+' mark color');used.add(at);
 }
 assert.equal(used.size,allowed.length);
 for(let i=ni;i<body.index.count;i++)assert.ok(body.index.getX(i)>=n,row+' mark stays off base vertices');
 for(const [k,a]of Object.entries(body.attributes))g.setAttribute(k,new THREE.BufferAttribute(a.array.slice(0,n*a.itemSize),a.itemSize,a.normalized));
 g.setIndex(new THREE.BufferAttribute(body.index.array.slice(0,ni),1));return g;
}
function verifyGeometryAndPalette(row,b,d){
 const bg=geos(b),dg=geos(d);assert.equal(dg.length,bg.length);const drawn=dg[0];dg[0]=withoutMarks(row,bg[0],drawn);
 let baseBytes=0,candidateBytes=0,baseTriangles=0,candidateTriangles=0,changed=0;
 const names=['body','ink',...Object.keys(b.parts)];
 const colors=Object.entries(palette[row]).map(([x,y])=>[new THREE.Color(x),new THREE.Color(y)]);
 for(let j=0;j<bg.length;j++){
  const x=bg[j],y=dg[j];assert.deepEqual(Object.keys(y.attributes).sort(),Object.keys(x.attributes).sort());
  for(const name of Object.keys(x.attributes)){
   const a=x.attributes[name],c=y.attributes[name];assert.equal(c.itemSize,a.itemSize);assert.equal(c.normalized,a.normalized);assert.equal(c.array.constructor,a.array.constructor);assert.equal(c.array.length,a.array.length);
   baseBytes+=a.array.byteLength;candidateBytes+=c.array.byteLength;if(name!=='color')assert.deepEqual(bytes(c),bytes(a));
  }
  assert.equal(y.index.itemSize,x.index.itemSize);assert.equal(y.index.array.constructor,x.index.array.constructor);assert.deepEqual(bytes(y.index),bytes(x.index));
  baseBytes+=x.index.array.byteLength;candidateBytes+=y.index.array.byteLength;baseTriangles+=x.index.count/3;candidateTriangles+=y.index.count/3;
  const fixed=j===0||(j>1&&b.parts[names[j]].mat==='body'&&!b.parts[names[j]].hidden),a=x.attributes.color,c=y.attributes.color;
  for(let i=0;i<a.count;i++){
   let expected=[a.getX(i),a.getY(i),a.getZ(i)];
   if(fixed)for(const [from,to]of colors)if(expected.every((v,k)=>Math.abs(v-[from.r,from.g,from.b][k])<1e-6)){
    const target=to;
    expected=Array.from(new Float32Array([target.r,target.g,target.b]));changed++;break;
   }
   assert.deepEqual([c.getX(i),c.getY(i),c.getZ(i)],expected,`${row}/${names[j]}/${i} palette`);
  }
 }
 assert.ok(changed>0);assert.equal(candidateBytes,baseBytes);assert.equal(candidateTriangles,baseTriangles);
 // The report covers the drawn model, sidemarks included.
 const size=g=>g.index.array.byteLength+Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0);
 candidateTriangles+=(drawn.index.count-dg[0].index.count)/3;candidateBytes+=size(drawn)-size(dg[0]);
 assert.equal(candidateTriangles-baseTriangles,marks[row]?.triangles??0);
 return {row,triangles:candidateTriangles,baseGeometryBytes:baseBytes,candidateGeometryBytes:candidateBytes,deltaTriangles:candidateTriangles-baseTriangles,deltaGeometryBytes:candidateBytes-baseBytes,deltaChannels:dg.length-bg.length,changedVertices:changed};
}

const rows=['Blaster_LightShort_01','Blaster_Precision_01'];
function equalGeometry(a,b){assert.equal(geos(a).length,geos(b).length);for(let i=0;i<geos(a).length;i++){const x=geos(a)[i],y=geos(b)[i];assert.deepEqual(Object.keys(x.attributes),Object.keys(y.attributes));for(const k of Object.keys(x.attributes))assert.deepEqual(bytes(x.attributes[k]),bytes(y.attributes[k]));assert.deepEqual(bytes(x.index),bytes(y.index));}}
function contract(d){const r={};for(const [k,v] of Object.entries(d))if(!['body','ink','parts','variantSourceRow','baseModelId'].includes(k))r[k]=v;r.parts=Object.fromEntries(Object.entries(d.parts).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).filter(([x])=>x!=='src'))]));return r;}
for(const row of rows){
 test(row+' keeps full geometry, material channels, ink and exact fixed palette',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId),b=base.build(fresh()),d=spec.build(fresh());assert.equal(spec.sourceRow,row);const registered=buildWeaponModel(row,fresh());assert.equal(registered.modelVariantId,row);assert.equal(registered.modelId,spec.baseId);equalGeometry(d,registered);console.log(JSON.stringify(verifyGeometryAndPalette(row,b,d)));assert.deepEqual(contract(d),contract(b));assert.equal(spec.animate,base.animate);assert.equal(spec.pose,base.pose);assert.equal(spec.sourceModel,base.sourceModel);for(const g of geos(d))for(const a of Object.values(g.attributes))for(const v of a.array)assert.ok(Number.isFinite(v));});
 test(row+' rebuild isolation and native trigger/can channels remain unchanged',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId),before=base.build(fresh());const d=spec.build(fresh());const after=base.build(fresh());equalGeometry(before,after);for(const [name,part]of Object.entries(d.parts)){assert.deepEqual(contract(d).parts[name],contract(before).parts[name]);assert.notEqual(part.src,before.parts[name].src);}const again=spec.build(fresh());equalGeometry(d,again);d.body.attributes.color.setX(0,.123456);equalGeometry(before,after);equalGeometry(again,spec.build(fresh()));assert.equal(spec.animate,undefined,'both bases rely on unchanged shared native animation');assert.equal(spec.pose,undefined);});
 test(row+' rejects wrong color, geometry corruption, missing attributes and a base-only fallback',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId);for(const corrupt of [d=>d.body.attributes.color.setX(0,.123456),d=>d.body.attributes.position.setX(0,123),d=>d.body.deleteAttribute('normal'),...(marks[row]?[d=>d.body.setIndex([...d.body.index.array].slice(0,-3)),d=>d.body.attributes.color.setX(d.body.attributes.color.count-1,.123456)]:[])]){const b=base.build(fresh()),d=spec.build(fresh());corrupt(d);assert.throws(()=>verifyGeometryAndPalette(row,b,d));}assert.throws(()=>verifyGeometryAndPalette(row,base.build(fresh()),base.build(fresh())));});
}