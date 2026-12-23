// Produce optional terrain-bound Turf judge packs from exact placed records.
// Usage: npm ci; node patches/native-stages/tools/precompute-turf.mjs inkblot crableg
// Override INKWAVE_PREBUILT_ROOT for trusted restored LFS input.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {deflateSync} from 'node:zlib';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {PREBUILT_ROOT} from '../../../scripts/lib/inkwave-native-prebuilt.mjs';
import {TURF_PACK_ROOT, contentSha, turfRulesSha} from '../../../scripts/lib/inkwave-turf-precompute.mjs';
import {PREBUILT_SCHEMA, unpackFaces} from '../runtime/prebuilt-format.mjs';
import {TURF_PACK_SCHEMA, packTurfLevel, validTurfPack} from '../runtime/turf-precompute.mjs';

const ROOT=fileURLToPath(new URL('../../../',import.meta.url));
const source=path.join(ROOT,'inkwave-public');
const esbuild=await import(process.env.ESBUILD_MODULE?pathToFileURL(process.env.ESBUILD_MODULE).href:'esbuild');
const bundle=await esbuild.build({
 stdin:{resolveDir:path.join(ROOT,'patches/native-stages/runtime'),contents:`
  export {NativeLevel} from './native-level.mjs';
  export {nativeDetailPlanes} from './native-paint-detail.mjs';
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
const {NativeLevel,nativeDetailPlanes}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const types={Float32Array,Float64Array,Uint32Array,Int32Array,Uint8Array};
const rulesSha256=turfRulesSha(source);
const ids=process.argv.slice(2);
if(!ids.length||ids.some(id=>!/^[-a-z0-9]+$/.test(id)))throw Error('Supply reviewed prebuilt stage IDs');
fs.mkdirSync(TURF_PACK_ROOT,{recursive:true});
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
 const level=new NativeLevel(data),{packed,planes}=packTurfLevel(level,nativeDetailPlanes(level)),asset=deflateSync(packed,{level:6});
 const spec={schema:TURF_PACK_SCHEMA,id,sourceStageSha256:contentSha(stage),rulesSha256,
   cells:level.mask.length,faces:level.faces.length,planes,waterY:level.nativeWaterY,
   bytes:packed.length,sha256:contentSha(packed),assetBytes:asset.length,assetSha256:contentSha(asset)};
 if(!validTurfPack(spec))throw Error('Oversized or invalid turf pack: '+id);
 fs.writeFileSync(path.join(TURF_PACK_ROOT,id+'.bin'),asset);
 fs.writeFileSync(path.join(TURF_PACK_ROOT,id+'.json'),JSON.stringify(spec,null,2)+'\n');
 console.log(JSON.stringify({...spec,warmFaces:level.faces.reduce((n,f)=>n+!!f._uvIndex,0)}));
}
