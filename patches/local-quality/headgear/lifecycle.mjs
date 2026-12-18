// Owned rigid head-bone attachments; no shared body/hair geometry is modified or disposed.
import * as THREE from 'three';
import {G} from '../../../src/core/ctx.js';
import {headSurf} from '../../../src/game/character-geo.js';
import {HEADGEAR} from './catalog.mjs';
import {withHeadgearSignals} from '../../../src/game/character-mats.js';
const states=new WeakMap();
const tiers=['hero','game','far'];
// Face accessories deliberately bypass hat analysis: no crown, curl flattening, or hair variants.
const neutralFit=Object.freeze({offIn:()=>0,preserveHair:true});
const ALLOWED_ATTRS=new Set(['position','normal','uv','color']);
const OPTIONAL_ATTRS=['normal','uv','color'];

function copyAttribute(out,attr,vertOffset){
 const count=attr.count,itemSize=attr.itemSize,base=vertOffset*itemSize;
 if(!attr.isInterleavedBufferAttribute&&attr.array instanceof Float32Array&&attr.array.length===count*itemSize){
  out.set(attr.array,base);return;
 }
 for(let i=0;i<count;i++){
  const dst=base+i*itemSize;
  out[dst]=attr.getX(i);
  if(itemSize>1)out[dst+1]=attr.getY(i);
  if(itemSize>2)out[dst+2]=attr.getZ(i);
  if(itemSize>3)out[dst+3]=attr.getW(i);
 }
}

function flipGeometryWinding(geo){
 if(geo.index){
  const arr=geo.index.array;
  for(let i=0;i+2<arr.length;i+=3){const t=arr[i+1];arr[i+1]=arr[i+2];arr[i+2]=t;}
  geo.index.needsUpdate=true;
  return;
 }
 const pos=geo.attributes.position;if(!pos)return;
 const count=pos.count;
 for(const attr of Object.values(geo.attributes)){
  const s=attr.itemSize,arr=attr.array;
  if(!arr||attr.isInterleavedBufferAttribute)continue;
  for(let v=0;v+2<count;v+=3){
   const b=(v+1)*s,c=(v+2)*s;
   for(let k=0;k<s;k++){const t=arr[b+k];arr[b+k]=arr[c+k];arr[c+k]=t;}
  }
  attr.needsUpdate=true;
 }
}

export function mergeRigidGeometries(geometries){
 if(!Array.isArray(geometries)||geometries.length===0)return null;
 let totalVerts=0,anyIndexed=false,totalIdx=0;
 const first=geometries[0];
 if(!first?.attributes?.position||first.attributes.position.itemSize!==3)return null;
 const optionalSpecs=[];
 for(const name of OPTIONAL_ATTRS){
  const a=first.attributes[name];
  if(a)optionalSpecs.push({name,itemSize:a.itemSize,normalized:!!a.normalized});
 }
 for(const g of geometries){
  if(!g?.attributes?.position||g.attributes.position.itemSize!==3||g.attributes.position.count<=0)return null;
  if(g.morphAttributes&&Object.keys(g.morphAttributes).length>0)return null;
  for(const key of Object.keys(g.attributes))if(!ALLOWED_ATTRS.has(key))return null;
  for(const name of OPTIONAL_ATTRS){
   const a=g.attributes[name],spec=optionalSpecs.find(s=>s.name===name);
   if(Boolean(a)!==Boolean(spec))return null;
   if(a&&(a.itemSize!==spec.itemSize||Boolean(a.normalized)!==spec.normalized))return null;
  }
  const vCount=g.attributes.position.count;
  totalVerts+=vCount;
  if(g.index){anyIndexed=true;totalIdx+=g.index.count;}
  else totalIdx+=vCount;
 }
 const posOut=new Float32Array(totalVerts*3);
 const optOut=optionalSpecs.map(spec=>({...spec,array:new Float32Array(totalVerts*spec.itemSize)}));
 const idxOut=anyIndexed?(totalVerts>65535?new Uint32Array(totalIdx):new Uint16Array(totalIdx)):null;
 let vertOffset=0,idxOffset=0;
 for(const g of geometries){
  const pos=g.attributes.position,vCount=pos.count;
  copyAttribute(posOut,pos,vertOffset);
  for(const spec of optOut)copyAttribute(spec.array,g.attributes[spec.name],vertOffset);
  if(idxOut){
   if(g.index){
    const src=g.index.array;
    for(let i=0;i<src.length;i++)idxOut[idxOffset++]=src[i]+vertOffset;
   }else{
    for(let i=0;i<vCount;i++)idxOut[idxOffset++]=vertOffset+i;
   }
  }
  vertOffset+=vCount;
 }
 const merged=new THREE.BufferGeometry();
 merged.setAttribute('position',new THREE.BufferAttribute(posOut,3));
 for(const spec of optOut)merged.setAttribute(spec.name,new THREE.BufferAttribute(spec.array,spec.itemSize,spec.normalized));
 if(idxOut)merged.setIndex(new THREE.BufferAttribute(idxOut,1));
 merged.computeBoundingBox();
 merged.computeBoundingSphere();
 return merged;
}

export function mergeStaticHeadgearByMaterial(group){
 if(!group)return group;
 group.updateMatrixWorld(true);
 const groupInv=new THREE.Matrix4().copy(group.matrixWorld).invert();
 const relMat=new THREE.Matrix4();
 const byMat=new Map();
 group.traverse(m=>{
  if(!m.isMesh||m.isSkinnedMesh||m.isInstancedMesh||!m.geometry||!m.material||Array.isArray(m.material)||m.children.length!==0)return;
  for(let cur=m;cur&&cur!==group;cur=cur.parent){if(cur.visible===false)return;}
  let matBuckets=byMat.get(m.material);
  if(!matBuckets){matBuckets=new Map();byMat.set(m.material,matBuckets);}
  const key=`${m.castShadow?1:0}|${m.receiveShadow?1:0}|${m.renderOrder||0}`;
  let bucket=matBuckets.get(key);
  if(!bucket){bucket=[];matBuckets.set(key,bucket);}
  bucket.push(m);
 });
 const merges=[];
 for(const matBuckets of byMat.values()){
  for(const bucket of matBuckets.values()){
   if(bucket.length<2)continue;
   const bakedGeos=[];
   for(const m of bucket){
    relMat.multiplyMatrices(groupInv,m.matrixWorld);
    const baked=m.geometry.clone();
    baked.applyMatrix4(relMat);
    if(relMat.determinant()<0)flipGeometryWinding(baked);
    bakedGeos.push(baked);
   }
   const mergedGeo=mergeRigidGeometries(bakedGeos);
   for(const b of bakedGeos)b.dispose();
   if(!mergedGeo)continue;
   const sample=bucket[0];
   const mergedMesh=new THREE.Mesh(mergedGeo,sample.material);
   mergedMesh.castShadow=sample.castShadow;
   mergedMesh.receiveShadow=sample.receiveShadow;
   mergedMesh.renderOrder=sample.renderOrder;
   mergedMesh.frustumCulled=bucket.every(m=>m.frustumCulled!==false);
   const shellMesh=bucket.find(m=>m.name==='shell');
   mergedMesh.name=shellMesh?'shell':(bucket.find(m=>m.name)?.name||'');
   merges.push({bucket,mergedMesh});
  }
 }
 const addedGeos=new Set();
 if(merges.length>0){
  const replacedGeos=new Set();
  for(const {bucket,mergedMesh} of merges){
   for(const m of bucket){replacedGeos.add(m.geometry);m.removeFromParent();}
   group.add(mergedMesh);
   addedGeos.add(mergedMesh.geometry);
  }
  const liveGeos=new Set();
  group.traverse(o=>{if(o.isMesh&&o.geometry)liveGeos.add(o.geometry);});
  for(const g of replacedGeos)if(!liveGeos.has(g))g.dispose();
 }
 const origDispose=group.userData?.dispose||group.dispose;
 if(origDispose||addedGeos.size>0){
  let disposed=false;
  const wrappedDispose=function(){
   if(disposed)return;
   disposed=true;
   const disposedByOrig=new Set();
   const listeners=[];
   for(const g of addedGeos){
    if(typeof g.addEventListener==='function'){
     const onDispose=()=>disposedByOrig.add(g);
     g.addEventListener('dispose',onDispose);
     listeners.push([g,onDispose]);
    }
   }
   try{if(origDispose)origDispose.call(group);}
   finally{for(const [g,onDispose] of listeners)g.removeEventListener('dispose',onDispose);}
   for(const g of addedGeos)if(!disposedByOrig.has(g))g.dispose();
   group.removeFromParent();
  };
  if(!group.userData)group.userData={};
  group.userData.dispose=wrappedDispose;
  if(typeof group.dispose==='function')group.dispose=wrappedDispose;
 }
 return group;
}

function disposeGroup(group){const fn=group.userData.dispose||group.dispose;if(fn)fn.call(group);group.removeFromParent();}
export function disposeHeadgear(c){const s=states.get(c);if(!s)return;states.delete(c);for(const group of s.groups.values())disposeGroup(group);s.groups.clear();}
function state(c){
 const item=HEADGEAR.find(x=>x.id===c.style.hat);if(!item){disposeHeadgear(c);return null;}
 // The factory must consume the same setting that owns this cache. The last
 // body material construction may have set a different global quality.
 const quality=G.settings?.quality||'high';
 const signature=[c.style.hair,c.style.hat,c.style.brows,quality].join(':');
 let s=states.get(c);if(s?.signature!==signature){disposeHeadgear(c);s={signature,item,quality,groups:new Map(),active:null};states.set(c,s);}return s;
}
// Native fit analysis precedes tessellation and is identical across LODs. Borrow it
// from Character's live owned hair entry, including during headgear-only warmup.
// Never call legacy getHairStyle: it permanently retains geometry in native _hair.
// A restyled Character (the pooled locker portrait kid) still holds entries for
// earlier looks, so only entries keyed on the current hair.hat.brows qualify.
function ownedFit(c,lod){
 const look=[c.style.hair,c.style.hat,c.style.brows].map(v=>Math.round(Number(v)||0)).join('.')+'.';
 const held=(c.hairKeys483||[]).filter(r=>typeof r.key!=='string'||r.key.startsWith(look));
 return (held.find(r=>r.lod===lod)?.entry||held[0]?.entry||c.hairAnatomy483?.entry)?.hatContext;
}
function obtain(c,s,lod){
 if(!tiers.includes(lod))throw Error('Invalid headgear LOD: '+lod);
 let group=s.groups.get(lod);if(!group){const fit=s.item.fit.preserveHair?neutralFit:ownedFit(c,lod);if(!fit)throw Error('Native headgear clearance missing');group=s.item.create({lod,quality:s.quality,inkColor:c.color,headSurface:headSurf,offIn:fit.offIn,clearance:fit.offIn,ctx:fit,helpers:{headSurf}});mergeStaticHeadgearByMaterial(group);group.traverse(o=>{for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[])withHeadgearSignals(m,c.u);});group.name='headgear:'+s.item.key+':'+lod;group.visible=false;c.bones.head.add(group);s.groups.set(lod,group);}return group;
}
export function syncHeadgear(c,lod){if(!c.bones?.head)return;const s=state(c);if(!s)return;const next=obtain(c,s,lod);for(const group of s.groups.values())group.visible=group===next;s.active=lod;}
export function warmHeadgear(c){if(!c.bones?.head)return;const s=state(c);if(!s)return;for(const lod of tiers)obtain(c,s,lod);if(s.active)syncHeadgear(c,s.active);}
export function setHeadgearColor(c,color){const s=states.get(c);if(!s)return;for(const group of s.groups.values()){const fn=group.userData.setInkColor||group.setInkColor;if(fn)fn.call(group,color);}}
export function headgearState(c){const s=states.get(c);return s?{signature:s.signature,active:s.active,groups:[...s.groups.entries()].map(([lod,group])=>({lod,group}))}:null;}
