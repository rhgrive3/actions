import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentSha, turfRulesSha } from './inkwave-turf-precompute.mjs';
import { adaptBuildSource } from '../inkwave-source-composition.mjs';

const ROOT=fileURLToPath(new URL('../../',import.meta.url));
const TOOLS=path.join(ROOT,'patches/native-stages/tools');
export const VISUAL_DETAIL_ISLAND_ROOT=path.join(TOOLS,'visual-detail-islands');
const SHA=/^[a-f0-9]{64}$/;

// Both collision-plane grouping and the offline reachability witness are
// authorization inputs. Render pose/alias mapping also bind to this edition.
export function visualDetailIslandRulesSha(sourceRoot){
 const paths=[
  'patches/native-stages/tools/visual-detail-island-analysis.mjs',
  'patches/native-stages/tools/precompute-visual-detail-islands.mjs',
  'patches/native-stages/runtime/native-nav.mjs',
  'patches/native-stages/runtime/native-physics.mjs',
  'patches/native-stages/runtime/native-render.mjs',
  ...['native-climb','native-drop','native-surge','native-jump-attach','native-approach'].map(name=>'patches/native-stages/runtime/'+name+'.mjs'),
 ];
 const source=sourceRoot??path.join(ROOT,'inkwave-public');
 const composed=['src/game/nav.js','src/game/physics.js'].map(p=>contentSha(adaptBuildSource(p,fs.readFileSync(path.join(source,p),'utf8'))));
 return contentSha(JSON.stringify([turfRulesSha(source),...composed,...paths.map(p=>contentSha(fs.readFileSync(path.join(ROOT,p))))]));
}

export function validVisualDetailIslands(plan){
 if(plan?.schema!==1||!SHA.test(plan.sourceStageSha256)||!SHA.test(plan.rulesSha256)||
    !Number.isSafeInteger(plan.baseMax)||plan.baseMax<1||plan.baseMax>=65535||
    !Array.isArray(plan.overrides)||!plan.overrides.length||plan.overrides.length>8192)return false;
 let last=-1;const aliases=new Map();
 for(const row of plan.overrides){
  if(!Array.isArray(row)||row.length!==4)return false;
  const [face,base,id,y]=row;
  if(!Number.isSafeInteger(face)||face<=last||face>0xffffff||!Number.isSafeInteger(base)||base<1||base>plan.baseMax||
     !Number.isSafeInteger(id)||id<=plan.baseMax||id>65535||!Number.isFinite(y))return false;
  const a=aliases.get(id);
  if(a&&(a[0]!==base||!Object.is(a[1],y)))return false;
  if(!a)aliases.set(id,[base,y]);
  last=face;
 }
 return true;
}

export function readVisualDetailIslands(id,stageSha256,rulesSha256,root=VISUAL_DETAIL_ISLAND_ROOT){
 if(!/^[a-z0-9-]+$/.test(id))return null;
 try{
  const file=path.join(root,id+'.json'),stat=fs.statSync(file);
  if(!stat.isFile()||stat.size>512*1024)return null;
  const plan=JSON.parse(fs.readFileSync(file,'utf8'));
  if(plan.id!==id||plan.sourceStageSha256!==stageSha256||plan.rulesSha256!==rulesSha256||!validVisualDetailIslands(plan))return null;
  // Runtime checks its exact source/plane topology as well. No extra request
  // or unverified runtime geometric inference.
  return {schema:1,sourceStageSha256:plan.sourceStageSha256,baseMax:plan.baseMax,overrides:plan.overrides};
 }catch{return null;}
}

// Site metadata counts against the uncompressed revision budget. Keep the signed
// source table as-is; the emitted module restores the same arrays synchronously.
// Share the exact Float64 heights, delta-code base and face IDs, derive consecutive
// alias IDs and omit an unchanged palette index. An uncommon nonconsecutive bank
// can keep the original JSON representation without any change to its semantics.
export function emitNativeStageConfig(config) {
 const plain='export const nativeStageBuild = '+JSON.stringify(config)+';';
 const stages=config?.prebuilt?.stages, packed=[];
 if(stages) for(const [id,entry] of Object.entries(stages)){
  const plan=entry.visualDetailIslands, rows=plan?.overrides;
  if(!Array.isArray(rows)||!rows.length)continue;
  const palette=[...new Map(rows.map(([,base,alias,height])=>[alias,[base,alias,height]])).values()].sort((a,b)=>a[1]-b[1]);
  if(!palette.every((row,i)=>row[1]===plan.baseMax+i+1))continue;
  const heights=[...new Set(palette.map(row=>row[2]))], index=new Map(heights.map((y,i)=>[y,i]));
  const bytes=[],scratch=Buffer.alloc(8);
  function append(n){
   while(n>=128){bytes.push(n%128+128);n=Math.floor(n/128);}
   bytes.push(n);
  }
  append(heights.length);
  for(const height of heights){scratch.writeDoubleLE(height);bytes.push(...scratch);}
  append(palette.length);
  let base=0;
  for(const [next, , height] of palette){
   const delta=next-base;append(2*Math.abs(delta)+Number(delta<0));append(index.get(height));base=next;
  }
  let face=-1,last=-1;
  for(const [current, , alias] of rows){
   const slot=alias-plan.baseMax-1,changed=slot!==last;
   append(2*(current-face)+Number(changed));
   if(changed)append(slot);
   face=current;last=slot;
  }
  const data=Buffer.from(bytes).toString('base64');
  if(data.length+2<JSON.stringify(rows).length)packed.push([id,data]);
 }
 if(!packed.length)return plain;
 const emitStages={...stages};
 for(const [id] of packed){
  const entry=stages[id];
  emitStages[id]={...entry,visualDetailIslands:{...entry.visualDetailIslands,overrides:[]}};
 }
 const emitted={...config,prebuilt:{...config.prebuilt,stages:emitStages}};
 const source='export const nativeStageBuild = '+JSON.stringify(emitted)+';\n'+
  'function unpackNativeInk(s,m){const b=Uint8Array.from(atob(s),c=>c.charCodeAt(0)),v=new DataView(b.buffer),r=[];'+
  'let i=0,f=-1,k=-1,o=0;const read=()=>{let n=0,p=1,x;do{x=b[i++];n+=(x&127)*p;p*=128;}while(x>=128);return n;};'+
  'const heights=Array.from({length:read()},()=>{const y=v.getFloat64(i,true);i+=8;return y;}),'+
  'p=Array.from({length:read()},(_,j)=>{const z=read();o+=(z&1)?-(z>>>1):(z>>>1);return[o,m+j+1,heights[read()]];});'+
  'while(i<b.length){const z=read();f+=z>>>1;if(z&1)k=read();r.push([f,...p[k]]);}return r;}\n'+
  packed.map(([id,data])=>'nativeStageBuild.prebuilt.stages['+JSON.stringify(id)+
   '].visualDetailIslands.overrides=unpackNativeInk('+JSON.stringify(data)+','+stages[id].visualDetailIslands.baseMax+');').join('\n');
 return source.length<plain.length?source:plain;
}
