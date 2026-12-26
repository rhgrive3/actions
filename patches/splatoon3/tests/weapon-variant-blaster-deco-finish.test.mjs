import test from 'node:test';import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
let THREE,modelSpec,buildWeaponModel,printMaterial;test.before(async()=>{const f=await fixture({extraExports:`export {weaponModelSpec,buildWeaponModel} from './patches/splatoon3/runtime/weapon-models/registry.mjs'; export {M} from './patches/splatoon3/runtime/weapon-models/kit.mjs';`});THREE=f.THREE;modelSpec=f.weaponModelSpec;buildWeaponModel=f.buildWeaponModel;printMaterial=f.M.print;});
const fresh=()=>({kind:'blaster',parts:{}}),geos=d=>[d.body,d.ink,...Object.values(d.parts).map(p=>p.src)];
const palette={"Blaster_Middle_01": {"#d5262b": "#eeece6"}, "Blaster_Light_01": {"#d0234f": "#3e48b9"}};
const bytes=a=>Buffer.from(a.array.buffer,a.array.byteOffset,a.array.byteLength);
const colorAt=(a,i)=>[a.getX(i),a.getY(i),a.getZ(i)];
function signedSideFace(geo,side,y,z){
 const p=geo.attributes.position,idx=geo.index.array;let hit;
 for(let i=0;i<idx.length;i+=3){
  const [a,b,c]=[idx[i],idx[i+1],idx[i+2]],ay=p.getY(a),az=p.getZ(a),uy=p.getY(b)-ay,uz=p.getZ(b)-az,vy=p.getY(c)-ay,vz=p.getZ(c)-az,det=uy*vz-uz*vy;
  if(side*det<1e-12)continue;
  const u=((y-ay)*vz-(z-az)*vy)/det,v=(uy*(z-az)-uz*(y-ay))/det;
  if(Math.min(u,v,1-u-v)<-1e-8)continue;
  const x=side*(p.getX(a)+u*(p.getX(b)-p.getX(a))+v*(p.getX(c)-p.getX(a)));
  if(!hit||x>hit.x)hit={i,x,vertices:[a,b,c]};
 }
 return hit;
}
// #2360 / #2365 reviewed the short Rapid Deco's three upper and two apron
// marks per side. Pro Deco is a separate kit. These prints should neither be
// buried in the rebuilt receiver nor append faces to gameplay/ink channels.
function assertRapidDecoPrint(g,start,firstIndex){
 const pos=g.attributes.position,c=g.attributes.color,m=g.attributes.aMat,idx=g.index.array;
 const dark=Array.from(new THREE.Color('#191b2a')),gold=Array.from(new THREE.Color('#ffdb4d'));
 const isColor=(i,expect)=>colorAt(c,i).every((v,k)=>Math.abs(v-expect[k])<1e-6);
 const n=new Set();
 for(let off=firstIndex;off<idx.length;off+=3){
  const face=[idx[off],idx[off+1],idx[off+2]],mark=Math.floor((face[0]-start)/10);
  assert.ok(mark>=0&&mark<20&&face.every(i=>Math.floor((i-start)/10)===mark),'print triangles stay within their own new flat glyph');
  assert.equal(new Set(face).size,3,'nondegenerate print triangle indices');
  const signature=face.slice().sort((a,b)=>a-b).join(',');
  assert.ok(!n.has(signature),'no duplicate print triangle');n.add(signature);
  const [a,b,e]=face,x=pos.getX(a),ay=pos.getY(a),az=pos.getZ(a),area=(pos.getY(b)-ay)*(pos.getZ(e)-az)-(pos.getZ(b)-az)*(pos.getY(e)-ay);
  assert.ok(Math.sign(x)*area>1e-10,'nondegenerate triangles face outwards');
  assert.ok(face.every(i=>pos.getX(i)===x&&m.getX(i)===printMaterial&&isColor(i,mark%2?gold:dark)),'flat inkless print material and two fixed colors');
 }
 assert.equal(n.size,160,'twenty flat 8-triangle glyphs');
 for(const side of [-1,1])for(const [z,y,r,angle,x] of [[.104,.208,.018,.10,.0406],[.144,.210,.018,.10,.0406],[.184,.217,.018,.10,.0406],[.082,.068,.014,.88,.04765],[.113,.111,.014,.88,.04765]]){
  const cc=Math.cos(angle),ss=Math.sin(angle);
  for(const [a,b,flared] of [[.20,0,true],[.30,.08,true],[.30,-.08,true],[.41,0,true],[.61,0,false]]){
   const hit=signedSideFace(g,side,y+(a*ss+b*cc)*r,z+(a*cc-b*ss)*r);
   assert.ok(hit&&hit.i>=firstIndex&&Math.abs(hit.x-x-(flared?.00065:0))<1e-7&&hit.vertices.every(i=>isColor(i,flared?gold:dark)),'reviewed Rapid Deco fore/aft signs are visible over the receiver on both sides');
  }
 }
}
function verifyGeometryAndPalette(row,b,d){
 const bg=geos(b),dg=geos(d);assert.equal(dg.length,bg.length);
 let baseBytes=0,candidateBytes=0,baseTriangles=0,candidateTriangles=0,changed=0;
 const names=['body','ink',...Object.keys(b.parts)],decorated=row==='Blaster_Light_01';
 const colors=Object.entries(palette[row]).map(([x,y])=>[new THREE.Color(x),new THREE.Color(y)]);
 for(let j=0;j<bg.length;j++){
  const x=bg[j],y=dg[j],add=j===0&&decorated;assert.deepEqual(Object.keys(y.attributes).sort(),Object.keys(x.attributes).sort());
  for(const name of Object.keys(x.attributes)){
   const a=x.attributes[name],c=y.attributes[name];assert.equal(c.itemSize,a.itemSize);assert.equal(c.normalized,a.normalized);assert.equal(c.array.constructor,a.array.constructor);assert.equal(c.array.length,a.array.length+(add?200*c.itemSize:0));
   baseBytes+=a.array.byteLength;candidateBytes+=c.array.byteLength;if(name!=='color')assert.deepEqual(bytes(c).subarray(0,a.array.byteLength),bytes(a));
  }
  assert.equal(y.index.itemSize,x.index.itemSize);assert.equal(y.index.array.constructor,x.index.array.constructor);assert.equal(y.index.count,x.index.count+(add?480:0));assert.deepEqual(bytes(y.index).subarray(0,x.index.array.byteLength),bytes(x.index));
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
  if(add)assertRapidDecoPrint(y,x.attributes.position.count,x.index.count);
 }
 assert.ok(changed>0);
 assert.equal(candidateBytes-baseBytes,decorated?8960:0,'only reviewed fixed print buffer delta');
 assert.equal(candidateTriangles-baseTriangles,decorated?160:0,'only reviewed print face delta');
 return {row,triangles:candidateTriangles,baseGeometryBytes:baseBytes,candidateGeometryBytes:candidateBytes,deltaTriangles:candidateTriangles-baseTriangles,deltaGeometryBytes:candidateBytes-baseBytes,deltaChannels:dg.length-bg.length,changedVertices:changed};
}

const rows=['Blaster_Middle_01','Blaster_Light_01'];
function equalGeometry(a,b){assert.equal(geos(a).length,geos(b).length);for(let i=0;i<geos(a).length;i++){const x=geos(a)[i],y=geos(b)[i];assert.deepEqual(Object.keys(x.attributes),Object.keys(y.attributes));for(const k of Object.keys(x.attributes))assert.deepEqual(bytes(x.attributes[k]),bytes(y.attributes[k]));assert.deepEqual(bytes(x.index),bytes(y.index));}}
function contract(d){const r={};for(const [k,v] of Object.entries(d))if(!['body','ink','parts','variantSourceRow','baseModelId'].includes(k))r[k]=v;r.parts=Object.fromEntries(Object.entries(d.parts).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).filter(([x])=>x!=='src'))]));return r;}
for(const row of rows){
 test(row+' keeps full geometry, material channels, ink and exact fixed palette',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId),b=base.build(fresh()),d=spec.build(fresh());assert.equal(spec.sourceRow,row);const registered=buildWeaponModel(row,fresh());assert.equal(registered.modelVariantId,row);assert.equal(registered.modelId,spec.baseId);equalGeometry(d,registered);console.log(JSON.stringify(verifyGeometryAndPalette(row,b,d)));assert.deepEqual(contract(d),contract(b));assert.equal(spec.animate,base.animate);assert.equal(spec.pose,base.pose);assert.equal(spec.sourceModel,base.sourceModel);for(const g of geos(d))for(const a of Object.values(g.attributes))for(const v of a.array)assert.ok(Number.isFinite(v));});
 test(row+' rebuild isolation and native trigger/can channels remain unchanged',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId),before=base.build(fresh());const d=spec.build(fresh());const after=base.build(fresh());equalGeometry(before,after);for(const [name,part]of Object.entries(d.parts)){assert.deepEqual(contract(d).parts[name],contract(before).parts[name]);assert.notEqual(part.src,before.parts[name].src);}const again=spec.build(fresh());equalGeometry(d,again);d.body.attributes.color.setX(0,.123456);equalGeometry(before,after);equalGeometry(again,spec.build(fresh()));assert.equal(spec.animate,base.animate);assert.equal(spec.pose,undefined);});
 test(row+' rejects wrong color, geometry corruption, missing attributes and a base-only fallback',()=>{const spec=modelSpec(row),base=modelSpec(spec.baseId);for(const corrupt of [d=>d.body.attributes.color.setX(0,.123456),d=>d.body.attributes.position.setX(0,123),d=>d.body.deleteAttribute('normal')]){const b=base.build(fresh()),d=spec.build(fresh());corrupt(d);assert.throws(()=>verifyGeometryAndPalette(row,b,d));}assert.throws(()=>verifyGeometryAndPalette(row,base.build(fresh()),base.build(fresh())));});
}
test('short Rapid Deco rejects physically hidden prints and degenerate in-range glyph indices',()=>{
 const row='Blaster_Light_01',spec=modelSpec(row),base=modelSpec(spec.baseId),b=base.build(fresh());
 const pick=()=>spec.build(fresh()),start=b.body.attributes.position.count,first=b.body.index.count;
 const damaged=pick(),ix=damaged.body.index;
 assert.notEqual(ix.getX(first),ix.getX(first+1));
 ix.setX(first,ix.getX(first+1));
 assert.throws(()=>verifyGeometryAndPalette(row,b,damaged),/nondegenerate print triangle indices/);
 const hidden=pick(),p=hidden.body.attributes.position;
 // Move a complete dark+gold pair into the body while keeping signed planes,
 // colors, orientation, indices and counts intact.
 for(let i=start;i<start+20;i++)p.setX(i,p.getX(i)-Math.sign(p.getX(i))*.024);
 assert.throws(()=>verifyGeometryAndPalette(row,b,hidden),/reviewed Rapid Deco fore\/aft signs are visible/);
});
