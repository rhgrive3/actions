// Produce optional, display-only height island plans for authenticated stage data.
// Usage: npm ci; node patches/native-stages/tools/precompute-visual-detail-islands.mjs inkblot crableg
// Override INKWAVE_PREBUILT_ROOT for trusted restored LFS input.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {PREBUILT_ROOT} from '../../../scripts/lib/inkwave-native-prebuilt.mjs';
import {contentSha} from '../../../scripts/lib/inkwave-turf-precompute.mjs';
import {PREBUILT_SCHEMA, unpackFaces} from '../runtime/prebuilt-format.mjs';
import {VISUAL_DETAIL_ISLAND_ROOT, validVisualDetailIslands, visualDetailIslandRulesSha} from '../../../scripts/lib/inkwave-visual-detail-islands.mjs';
import {studyDetailLayerIslands, visualDetailHitWitness} from './visual-detail-island-analysis.mjs';

const ROOT=fileURLToPath(new URL('../../../',import.meta.url));
const source=path.join(ROOT,'inkwave-public');
const esbuild=await import(process.env.ESBUILD_MODULE?pathToFileURL(process.env.ESBUILD_MODULE).href:'esbuild');
const bundle=await esbuild.build({
 stdin:{resolveDir:path.join(ROOT,'patches/native-stages/runtime'),contents:`
  export {NativeLevel,layoutNativePaint} from './native-level.mjs';
  export {NativePhysics} from './native-physics.mjs';
  export {nativeDetailPlanes,isHorizontalDetailPlane} from './native-paint-detail.mjs';
  export {NavGraph} from '../../../src/game/nav.js';
  export {Vector3} from 'three';
 `},
 platform:'node',format:'esm',bundle:true,write:false,
 plugins:[{name:'composed-game',setup(build){
  build.onResolve({filter:/^three$/},()=>({path:path.join(source,'vendor/three/build/three.module.js')}));
  build.onResolve({filter:/^three\/addons\//},({path:spec})=>({path:path.join(source,'vendor/three/jsm',spec.slice('three/addons/'.length))}));
  build.onResolve({filter:/^\.\.(\/\.\.)*\/(src|vendor|patches)\//},({path:spec,resolveDir})=>{
   const absolute=path.resolve(resolveDir,spec),rel=path.relative(ROOT,absolute);
   const inSource=path.relative(source,absolute);
   if(inSource.startsWith('patches/'))return {path:path.join(ROOT,inSource)};
   if(rel.startsWith('src/')||rel.startsWith('vendor/'))return {path:path.join(source,rel)};
  });
  build.onLoad({filter:/\.js$/},({path:file})=>{
   const rel=path.relative(source,file);
   if(rel.startsWith('src/'))return {contents:adaptBuildSource(rel,fs.readFileSync(file,'utf8')),loader:'js'};
  });
 }}],
});
const {NativeLevel,layoutNativePaint,NativePhysics,NavGraph,Vector3,nativeDetailPlanes,isHorizontalDetailPlane}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
// Include only individually rendered, reviewed welded groups. A changed
// canonical stage must be reviewed again rather than reuse the plane ID.
const reviewedGroups={scorch:{
 sourceSha256:'b5a99be9fc94e1ec5a011eb484111fd309189f9116baf7e07f8fd54f464016bb',
 owner:45,witnessFace:2469,faces:[2469,2471,3615,3625],
}};
const types={Float32Array,Float64Array,Uint32Array,Int32Array,Uint8Array};
const rulesSha256=visualDetailIslandRulesSha(source);
const ids=process.argv.slice(2);
if(!ids.length||ids.some(id=>!/^[-a-z0-9]+$/.test(id)))throw Error('Supply reviewed prebuilt stage IDs');
fs.mkdirSync(VISUAL_DETAIL_ISLAND_ROOT,{recursive:true});
for(const id of ids){
 const dir=path.join(PREBUILT_ROOT,id);
 const stage=fs.readFileSync(path.join(dir,'stage.json'));
 const record=JSON.parse(stage);
 if(record.schema!==PREBUILT_SCHEMA||record.id!==id)throw Error('Invalid prebuilt stage: '+id);
 const data={...record.extra,manifest:record.manifest};
 for(const [key,{type,length,chunks}] of Object.entries(record.arrays)){
  if(!Object.hasOwn(types,type)||!Number.isSafeInteger(length)||length<0||!Array.isArray(chunks))
   throw Error('Invalid prebuilt array: '+key);
  const Type=types[type],array=new Type(length),target=new Uint8Array(array.buffer);
  let offset=0;
  for(const c of chunks){
   if(!/^[a-zA-Z0-9]+\.\d+\.bin$/.test(c.file))throw Error('Invalid prebuilt chunk: '+c.file);
   const bytes=fs.readFileSync(path.join(dir,c.file));
   if(bytes.length!==c.bytes||offset+bytes.length>target.length||contentSha(bytes)!==c.sha256)
    throw Error('Prebuilt chunk mismatch: '+c.file);
   target.set(bytes,offset);offset+=bytes.length;
  }
  if(offset!==target.length)throw Error('Incomplete prebuilt array: '+key);
  data[key]=array;
 }
 data.manifest.faces=unpackFaces(data.faceF64,data.faceI32,data.faceTriangleOffsets,data.faceTriangles);
 if(data.manifest.faces.length!==data.manifest.prebuiltFaces)throw Error('Incorrect face count: '+id);
 for(const field of ['faceF64','faceI32','faceTriangleOffsets','faceTriangles'])delete data[field];
 const level=new NativeLevel(data);
 layoutNativePaint({size:4096,level},18);
 const hasDualWitness=visualDetailHitWitness(level,{NativePhysics,NavGraph,Vector3});
 const report=studyDetailLayerIslands(level,nativeDetailPlanes(level),isHorizontalDetailPlane,hasDualWitness);
 const sourceStageSha256=contentSha(stage),reviewed=reviewedGroups[id];
 let overrides=report.overrides;
 if(reviewed){
  const {owner,witnessFace,faces}=reviewed, witness=report.witnessed.find(row=>row[0]===owner);
  if(sourceStageSha256!==reviewed.sourceSha256||!witness?.[1]?.faces.includes(witnessFace))
   throw Error('Visual island review needs the authenticated stage and exposed witness: '+id);
  const component=report.weldedByFace.get(witnessFace);
  const selected=overrides.filter(row=>row[1]===owner&&report.weldedByFace.get(row[0])===component);
  if(component===undefined||selected.length!==faces.length||selected.some((row,i)=>row[0]!==faces[i]||row[2]!==selected[0][2]))
   throw Error('Reviewed visual island membership changed: '+id);
  overrides=selected.map(([face,owner,,height])=>[face,owner,report.baseMax+1,height]);
 }
 const plan={schema:1,id,sourceStageSha256,rulesSha256,baseMax:report.baseMax,overrides};
 if(!validVisualDetailIslands(plan))throw Error('Invalid or empty visual island pack: '+id);
 fs.writeFileSync(path.join(VISUAL_DETAIL_ISLAND_ROOT,id+'.json'),JSON.stringify(plan)+'\n');
 console.log(JSON.stringify({id,sourceStageSha256:plan.sourceStageSha256,rulesSha256,faces:plan.overrides.length,
   witnesses:report.witnessed.length,unresolvedGroups:report.unresolved.length,extraPages:report.extraTiles.reduce((n,[,a,b])=>n+b-a,0)}));
}
