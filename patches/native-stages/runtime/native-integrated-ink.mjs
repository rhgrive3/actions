// Experimental single-pass source/ink renderer. Do not enable by default:
// material-space blending is not mathematically identical to the old
// post-lighting alpha composite. Geometry admission is independent of this
// visual/performance gate. No authoritative collision/paint data is changed.
import * as THREE from 'three';
import {createLevelMaterial} from '../../../src/world/levelMaterial.js';
import {enableNativePaintDetail} from './native-paint-detail.mjs';
import {consumeNativeWorkAsync} from './native-work.mjs';

const F=Math.fround;
const boxValid=b=>Array.isArray(b)&&b.length===2&&b.every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))&&b[0].every((v,i)=>v<=b[1][i]);
const overlap=(a,b)=>a[0].every((v,i)=>v<=b[1][i]+.02&&a[1][i]+.02>=b[0][i]);

// Exactly the same Float32 admission arithmetic as source-convert.collision.
// A degenerate display triangle does not consume a collision triangle ID.
function collisionAccepted(V,a,b,c){
 const x=F(V[b]-V[a]),y=F(V[b+1]-V[a+1]),z=F(V[b+2]-V[a+2]);
 const u=F(V[c]-V[a]),v=F(V[c+1]-V[a+1]),w=F(V[c+2]-V[a+2]);
 const nx=F(F(y*w)-F(z*v)),ny=F(F(z*u)-F(x*w)),nz=F(F(x*v)-F(y*u));
 const len=F(Math.sqrt(F(F(F(nx*nx)+F(ny*ny))+F(nz*nz))));
 return Number.isFinite(len)?len>1e-9:null;
}

export function* planIntegratedInkSteps(level,paint){
 const data=level.data,m=data.manifest,V=data.vertices,I=data.indices,T=data.triangles;
 const ids=data.objectIds,triFace=data.triangleFace,flags=data.flags,objects=m.objects;
 if(!V||!I||!T||!ids||!triFace||!flags||T.length!==ids.length*9||ids.length!==triFace.length||ids.length!==flags.length)return null;
 const byId=new Map();
 for(const f of paint.paintFaces){if(!Number.isSafeInteger(f.id)||f.id<0||byId.has(f.id)||level.faces[f.id]!==f)return null;byId.set(f.id,f);}
 const blockers=objects.filter(o=>o.active&&o.inkUnderlayMask);
 if(blockers.some(o=>!boxValid(o.bounds)))return null;
 const planes=enableNativePaintDetail.planes?.(level)||null;
 const plans=new Map(),fusedFaces=new Set(),metrics={objects:0,paintTriangles:0,baselineBytes:0,candidateBytes:0,excludedUnderlay:0,excludedDuplicate:0};
 // Reject exact coincident painted triangles (even across separate objects).
 // Partial coplanar overlaps still need browser visual validation.
 const duplicateKeys=new Map(),duplicateObjects=new Set(),pending=[];
 const collisionBits=new Uint32Array(T.buffer,T.byteOffset,T.length),duplicateNext=new Int32Array(ids.length).fill(-1);
 const avalanche=h=>{h^=h>>>16;h=Math.imul(h,0x85ebca6b);h^=h>>>13;h=Math.imul(h,0xc2b2ae35);return (h^(h>>>16))>>>0;};
 const word=i=>collisionBits[i]===0x80000000?0:collisionBits[i];
 const cornerHash=i=>avalanche(Math.imul(Math.imul(word(i)^0x811c9dc5,16777619)^word(i+1),16777619)^word(i+2));
 function triangleHash(i){let a=cornerHash(i*9),b=cornerHash(i*9+3),c=cornerHash(i*9+6),tmp;if(a>b){tmp=a;a=b;b=tmp;}if(b>c){tmp=b;b=c;c=tmp;}if(a>b){tmp=a;a=b;b=tmp;}return avalanche(Math.imul(Math.imul(a^0x811c9dc5,16777619)^b,16777619)^c);}
 const equalCorner=(a,b)=>T[a]===T[b]&&T[a+1]===T[b+1]&&T[a+2]===T[b+2];
 function equalTriangle(a,b){a*=9;b*=9;for(let k=0;k<3;k++){const first=b+k*3;if(!equalCorner(a,first))continue;const second=b+((k+1)%3)*3,third=b+((k+2)%3)*3;if((equalCorner(a+3,second)&&equalCorner(a+6,third))||(equalCorner(a+3,third)&&equalCorner(a+6,second)))return true;}return false;}
 let cid=0,work=0;
 for(let oi=0;oi<objects.length;oi++){
  const o=objects[oi];if(!o.collidable)continue;
  if(!o.active||!Number.isSafeInteger(o.vo)||!Number.isSafeInteger(o.vc)||!Number.isSafeInteger(o.io)||!Number.isSafeInteger(o.ic)||o.vo<0||o.vc<0||o.io<0||o.ic<0||o.ic%3||(o.vo+o.vc)*8>V.length||o.io+o.ic>I.length)return null;
  const src=m.materials[o.material]||{};
  const eligible=!o.background&&!o.glass&&!o.grate&&!o.dynamic&&!o.movable&&!o.animated&&!o.inkUnderlayMask&&!/_Water$/.test(o.material||'')&&!src.hasAlpha&&!src.maps?.opacity&&boxValid(o.bounds);
  const blocked=eligible&&blockers.some(b=>overlap(o.bounds,b.bounds));
  if(blocked)metrics.excludedUnderlay++;
  const corners=eligible&&!blocked?new Int32Array(o.ic/3).fill(-1):null,faceCounts=new Map();
  for(let t=0;t<o.ic/3;t++){
   if(++work%256===0)yield;
   const k=o.io+t*3,a=I[k],b=I[k+1],c=I[k+2];if(a>=o.vc||b>=o.vc||c>=o.vc)return null;
   const ai=(o.vo+a)*8,bi=(o.vo+b)*8,ci=(o.vo+c)*8;
   let matches=cid<ids.length&&ids[cid]===oi;
   if(matches)for(let j=0;j<3;j++)if(!Object.is(V[ai+j],T[cid*9+j])||!Object.is(V[bi+j],T[cid*9+3+j])||!Object.is(V[ci+j],T[cid*9+6+j])){matches=false;break;}
   if(!matches){const accepted=collisionAccepted(V,ai,bi,ci);if(accepted!==false)return null;continue;}
   const fid=triFace[cid];
   // A coincident NoPaint collision surface can also obscure fused ink.
   const key=triangleHash(cid),head=duplicateKeys.get(key)??-1;
   for(let prev=head;prev>=0;prev=duplicateNext[prev])if((fid>=0||triFace[prev]>=0)&&equalTriangle(cid,prev)){duplicateObjects.add(oi);duplicateObjects.add(ids[prev]);}
   duplicateNext[cid]=head;duplicateKeys.set(key,cid);
   if(fid>=0){
    const face=byId.get(fid);if(!(flags[cid]&2)||!face||face.object!==oi||!face.atlas)return null;
    if(corners){corners[t]=cid;faceCounts.set(fid,(faceCounts.get(fid)||0)+1);}
   }else if(fid!==-1)return null;
   cid++;
  }
  if(corners&&faceCounts.size)pending.push({o,oi,corners,faceCounts});
 }
 if(cid!==ids.length)return null;
 duplicateKeys.clear();
 for(const {o,oi,corners,faceCounts} of pending){
  if(duplicateObjects.has(oi)){metrics.excludedDuplicate++;continue;}
  let valid=true,paintTriangles=0;
  for(const [id,count] of faceCounts){const f=byId.get(id);if(count!==f.triangles?.length){valid=false;break;}let previous=-1;for(const tid of f.triangles){if(!Number.isSafeInteger(tid)||tid<=previous||ids[tid]!==oi||triFace[tid]!==id){valid=false;break;}previous=tid;}if(!valid)break;paintTriangles+=count;}
  if(!valid)continue;
  // A vertex at a chart boundary MUST split; original position, normal, UV
  // and winding remain bit-identical in the expanded source stream.
  const keys=new Map(),srcRefs=[],cornerRefs=[],remapped=new Uint32Array(o.ic);
  for(let k=0;k<o.ic;k++){
   if(++work%1024===0)yield;
   const source=I[o.io+k],ct=corners[Math.floor(k/3)],fid=ct<0?-1:triFace[ct];
   const key=source+'/'+fid;let out=keys.get(key);
   if(out===undefined){out=srcRefs.length;keys.set(key,out);srcRefs.push(source);cornerRefs.push(ct<0?-1:ct*3+k%3);}
   remapped[k]=out;
  }
  const n=srcRefs.length,index=n<=65535?new Uint16Array(remapped):remapped;
  // 32 original bytes + 8 paintUV + 8 localUV + 8 size + 12 tangent
  // + 12 chart normal + 1 wall + 1 eligibility + up to 4 plane = 86 bytes.
  // Baseline overlay: 63/65 bytes per expanded vertex + dynamic u32 index.
  const baseline=o.vc*32+o.ic*(o.vc<=65535?2:4)+paintTriangles*3*67;
  const candidate=n*86+index.byteLength;
  if(candidate>=baseline)continue;
  const vertices=new Float32Array(n*8),cornerMap=Int32Array.from(cornerRefs);
  const attrs={paintUv:new Float32Array(n*2),faceUv:new Float32Array(n*2),nativeFaceSize:new Float32Array(n*2),nativeWall:new Uint8Array(n),faceTan:new Float32Array(n*3),nativeInkNormal:new Float32Array(n*3),nativeInkAllowed:new Uint8Array(n),nativeDetailPlane:new Float32Array(n)};
  let maxPlane=0;
  for(let j=0;j<n;j++){
   if(++work%512===0)yield;
   const src=(o.vo+srcRefs[j])*8;vertices.set(V.subarray(src,src+8),j*8);
   const corner=cornerMap[j],j2=j*2,j3=j*3;
   if(corner<0){
    // The ink gate is constant per triangle. Use a valid tangent frame even
    // on excluded faces because the shared shader computes derivatives.
    attrs.faceTan[j3]=1;attrs.nativeInkNormal[j3+1]=1;attrs.nativeFaceSize[j2]=attrs.nativeFaceSize[j2+1]=1;
    continue;
   }
   const f=byId.get(triFace[Math.floor(corner/3)]),p=corner*3;
   const dx=T[p]-f.origin.x,dy=T[p+1]-f.origin.y,dz=T[p+2]-f.origin.z;
   const u=dx*f.u.x+dy*f.u.y+dz*f.u.z,v=dx*f.v.x+dy*f.v.y+dz*f.v.z,a=f.atlas;
   attrs.paintUv[j2]=(a.x+a.pad+u*a.ppm)/paint.size;attrs.paintUv[j2+1]=(a.y+a.pad+v*a.ppm)/paint.size;
   attrs.faceUv[j2]=u;attrs.faceUv[j2+1]=v;attrs.nativeFaceSize[j2]=f.su;attrs.nativeFaceSize[j2+1]=f.sv;
   attrs.faceTan.set([f.u.x,f.u.y,f.u.z],j3);attrs.nativeInkNormal.set([f.n.x,f.n.y,f.n.z],j3);
   attrs.nativeWall[j]=f.wall?1:0;attrs.nativeInkAllowed[j]=1;
   const plane=planes?.get(f)?.id||0;attrs.nativeDetailPlane[j]=plane;maxPlane=Math.max(maxPlane,plane);
  }
  if(maxPlane<65536)attrs.nativeDetailPlane=new Uint16Array(attrs.nativeDetailPlane);
  for(const a of Object.values(attrs))for(const x of a)if(!Number.isFinite(x))return null;
  const actualBytes=vertices.byteLength+index.byteLength+n+Object.values(attrs).reduce((s,a)=>s+a.byteLength,0);
  if(actualBytes>=baseline)continue;
  for(const id of faceCounts.keys())fusedFaces.add(byId.get(id));
  plans.set(o,{vertices,index,attrs,cornerMap,geometry:null});
  metrics.objects++;metrics.paintTriangles+=paintTriangles;metrics.baselineBytes+=baseline;metrics.candidateBytes+=actualBytes;
 }
 return {objects:plans,faces:fusedFaces,metrics,level,paint};
}
export function planIntegratedInk(level,paint,options){return consumeNativeWorkAsync(planIntegratedInkSteps(level,paint),options);}

const ITEMS={paintUv:2,faceUv:2,nativeFaceSize:2,nativeWall:1,faceTan:3,nativeInkNormal:3,nativeInkAllowed:1,nativeDetailPlane:1};
export function attachIntegratedAttributes(g,record){
 for(const [name,size] of Object.entries(ITEMS))g.setAttribute(name,new THREE.BufferAttribute(record.attrs[name],size));
 record.geometry=g;
 // Only UV is mutable. The upload releases all other CPU attribute copies;
 // the authoritative collision corner ID is enough to reproject on resize.
 for(const name of Object.keys(ITEMS))if(name!=='paintUv')g.attributes[name].onUpload(function(){this.array=null;});
 record.attrs=null;record.vertices=null;record.index=null;
}
// Event-driven material activation: bare objects use the original source
// shader, including its vertex-frequency ambient lighting. No frame scan.
// Unknown paint state is conservative; an atlas reset returns to bare state.
export function makeIntegratedActivation(plan){
 const records=[...plan.objects.values()],byFace=new Map();
 for(const face of plan.faces){
  const record=plan.objects.get(plan.level.data.manifest.objects[face.object]);
  if(!record?.mesh||!record.baseMaterial||!record.inkMaterial)throw Error('Integrated activation mapping');
  byFace.set(face,record);
 }
 const active=new Set();
 const set=(record,on)=>{
  if(on===active.has(record))return;
  if(on)active.add(record);else active.delete(record);
  record.mesh.material=on?record.inkMaterial:record.baseMaterial;
  plan.metrics.activeObjects=active.size;
 };
 plan.metrics.activeObjects=0;
 return {
  activate(face){const record=byFace.get(face);if(record)set(record,true);else this.all();},
  all(){for(const record of records)set(record,true);},
  clear(){for(const record of active)set(record,false);},
  // compileAsync snapshots materials synchronously in Three r186. Restore
  // actual assignments before yielding, including when compile throws.
  withAll(fn){
   const previous=records.map(record=>record.mesh.material);
   try{for(const record of records)record.mesh.material=record.inkMaterial;return fn();}
   finally{for(let i=0;i<records.length;i++)records[i].mesh.material=previous[i];}
  }
 };
}
export function refreshIntegratedAtlas(plan){
 const {paint,level}=plan,T=level.data.triangles,faceIds=level.data.triangleFace;
 for(const record of plan.objects.values()){
  const attr=record.geometry?.getAttribute('paintUv');if(!attr)continue;
  const uv=attr.array;
  for(let i=0;i<record.cornerMap.length;i++){
   const corner=record.cornerMap[i];if(corner<0)continue;
   const f=level.faces[faceIds[Math.floor(corner/3)]],a=f.atlas,p=corner*3;
   const dx=T[p]-f.origin.x,dy=T[p+1]-f.origin.y,dz=T[p+2]-f.origin.z;
   const u=dx*f.u.x+dy*f.u.y+dz*f.u.z,v=dx*f.v.x+dy*f.v.y+dz*f.v.z;
   uv[i*2]=(a.x+a.pad+u*a.ppm)/paint.size;uv[i*2+1]=(a.y+a.pad+v*a.ppm)/paint.size;
  }
  attr.needsUpdate=true;
 }
}

const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Integrated ink shader anchor: '+a.slice(0,100));return s.replace(a,b);};
// Reuse the production wet-ink shader, including its B-spline, normal/wake,
// ripples and detail-page sampling. Base albedo/normal/roughness are the
// original source maps, not the procedural Level texture library.
// This is a material-space approximation of the previous alpha composite.
export function integrateInkShader(shader,detail,specialize){
 let v=shader.vertexShader,f=shader.fragmentShader;
 v=replace(v,'attribute vec2 paintUv;','attribute vec2 paintUv;\nattribute vec3 nativeInkNormal;\nattribute float nativeInkAllowed;');
 v=replace(v,'vFaceData = vec4(0.0, 1.0, nativeFaceSize);','vFaceData = vec4(0.0, nativeInkAllowed, nativeFaceSize);');
 v=replace(v,'vWNorm = normalize(mat3(modelMatrix) * objectNormal);','vWNorm = normalize(mat3(modelMatrix) * nativeInkNormal);');
 // Keep the original see-through computation as an ink-only visibility mask.
 f=replace(f,'diffuseColor.a = 1.0;','float iwInkFade = 1.0;');
 f=replace(f,'if (uSeeA2C > 0.5) diffuseColor.a =','if (uSeeA2C > 0.5) iwInkFade =');
 f=replace(f,'else if (k > bay * 0.98 + 0.01) discard;','else if (k > bay * 0.98 + 0.01) iwInkFade = 0.0;');
 // Keep the native overlay's procedural under-ink relief and pigment
 // shading. The original source material is independently the bare base.
 f=replace(f,'float gInk = 0.0;','float gInk = 0.0;\nfloat iwOriginalInk = 0.0;');
 f=replace(f,'vec3 base = diffuseColor.rgb;','vec3 iwSourceBase = diffuseColor.rgb;\n  diffuseColor.rgb = vec3(1.0);\n  vec3 base = diffuseColor.rgb;');
 if(typeof specialize!=='function')throw Error('Missing native ink surface specialization');
 f=specialize(f);
 f=replace(f,'if (vFaceData.y > 0.5) {','if (vFaceData.y > 0.5 && gl_FrontFacing) {');
 f=replace(f,'diffuseColor.rgb = base;','iwOriginalInk = gInk;\n  gInk *= iwInkFade;\n  diffuseColor.rgb = mix(iwSourceBase, base, gInk);');
 f=replace(f,'roughnessFactor = mix(gBaseRough, mix(0.26, 0.14, gFresh), gInk);','roughnessFactor = mix(roughnessFactor, mix(gBaseRough, mix(0.26, 0.14, gFresh), iwOriginalInk), gInk);');
 f=replace(f,'metalnessFactor = gTexORM.b * (1.0 - gInk);','metalnessFactor = mix(metalnessFactor, gTexORM.b * (1.0 - iwOriginalInk), gInk);');
 f=replace(f,'normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);','if (gInk > 0.0) normal = normalize(mix(normal, normalize((viewMatrix * vec4(wn, 0.0)).xyz), gInk));');
 f=replace(f,'outgoingLight = min(outgoingLight, vec3(5.0));','if (gInk > 0.0) outgoingLight = min(outgoingLight, vec3(5.0));');
 if(detail){
  Object.assign(shader.uniforms,detail.uniforms);
  f=detail.decorate(f);
  v=replace(v,'#include <common>','#include <common>\nattribute float nativeDetailPlane;\nvarying float vNativeDetailPlane;');
  v=replace(v,'#include <project_vertex>','#include <project_vertex>\nvNativeDetailPlane = nativeDetailPlane;');
 }
 shader.vertexShader=v;shader.fragmentShader=f;
}
export function createIntegratedMaterial(plan,inkMat,texlib,props){
 const {paint}=plan,detail=inkMat.userData.nativePaintDetail;
 const mat=createLevelMaterial(paint.texture,paint.size,null,{paint,texlib,nativeInkOverlay:true});
 mat.setValues(props);mat.vertexColors=false;mat.alphaToCoverage=false;mat.envMapIntensity=1;
 mat.defaultAttributeValues={...mat.defaultAttributeValues,lightUv:[-1,-1]};
 const compile=mat.onBeforeCompile;
 // The existing level material remains the single owner of team colours,
 // atlas, time, ripples and swim-wake uniforms.
 mat.userData.uniforms=inkMat.userData.uniforms;
 if(!plan.beforeRender){
  let lastRenderer,lastFrame,lastTarget,lastClock;
  plan.beforeRender=function(renderer,...args){
   const frame=renderer.info?.render?.frame,target=renderer.getRenderTarget(),clock=paint.clock;
   if(frame!==undefined&&renderer===lastRenderer&&frame===lastFrame&&target===lastTarget&&clock===lastClock)return;
   inkMat.onBeforeRender(renderer,...args);
   lastRenderer=renderer;lastFrame=frame;lastTarget=target;lastClock=clock;
  };
 }
 mat.onBeforeRender=plan.beforeRender;
 const hook=(shader,specialize)=>{compile(shader);Object.assign(shader.uniforms,inkMat.userData.uniforms);integrateInkShader(shader,detail,specialize);};
 return {mat,hook};
}
