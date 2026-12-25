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
