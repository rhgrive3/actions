// A/B the actual authenticated runtime loader against real prebuilt array bytes.
// This measures local disk/stream/hash/face-decode time, not network or GPU FPS.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {Readable} from 'node:stream';
import {createHash,webcrypto} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {nativeStageCatalog,nativeBrowserStageIntegrity} from './lib/inkwave-native-stages.mjs';
import {admitPrebuiltStages} from './lib/inkwave-native-prebuilt.mjs';
const root=path.resolve('native-prebuilt'), id='mako', runtime=path.resolve('patches/native-stages/runtime');
const hash=b=>createHash('sha256').update(b).digest('hex');
const recordFile=path.join(root,id,'stage.json'), recordBytes=await fs.readFile(recordFile);
const pointer=execFileSync('git',['show','HEAD:native-prebuilt/mako/stage.json'],{encoding:'utf8'});
const pinned=pointer.match(/^oid sha256:([a-f0-9]{64})$/m),size=pointer.match(/^size (\d+)$/m);
assert(pinned&&size,'expected pinned LFS record');
assert.equal(recordBytes.length,Number(size[1]));assert.equal(hash(recordBytes),pinned[1]);
const record=JSON.parse(recordBytes);
const stage=nativeStageCatalog().stages.find(s=>s.id===id);
assert(stage,'current Mako definition missing');
const admission=admitPrebuiltStages([{...stage,integritySha256:nativeBrowserStageIntegrity(stage)}],root);
const admitted=admission.admitted[id];
const productionAdmitted=!!admitted;
assert(productionAdmitted||process.argv.includes('--allow-unadmitted-record'),
 'record not admitted by production build; stale='+admission.stale.join(',')+' missing='+admission.missing.join(','));
if(!productionAdmitted)console.warn('ARCHIVED PAYLOAD ONLY: production admission failed; no production reload claim');
if(admitted)assert.deepEqual(admitted,{bytes:recordBytes.length,stageSha256:pinned[1]});
const names=Object.keys(record.arrays), all=names.flatMap(k=>record.arrays[k].chunks.map(c=>c.file));
const display=['vertices','indices'].flatMap(k=>record.arrays[k].chunks.map(c=>c.file));
const bytes=files=>files.reduce((n,file)=>n+Object.values(record.arrays).flatMap(a=>a.chunks).find(c=>c.file===file).bytes,recordBytes.length);
assert.equal(new Set(all).size,all.length);
let requests;
const context=vm.createContext({URL,AbortController,DOMException,TextDecoder,ArrayBuffer,Uint8Array,Float32Array,Float64Array,Int32Array,Uint32Array,crypto:webcrypto,performance,setTimeout,clearTimeout,
 location:{href:'https://local.test/index.html'},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}},dispatchEvent(){},
 fetch:async(url,{signal}={})=>{
  const u=new URL(url),prefix='/native-prebuilt/'+id+'/';
  assert.equal(u.origin,'https://local.test');assert(u.pathname.startsWith(prefix));
  const file=u.pathname.slice(prefix.length);assert(file==='stage.json'||all.includes(file),'unexpected request '+file);
  if(signal?.aborted)throw new DOMException('Aborted','AbortError');
  const p=path.join(root,id,file), stat=await fs.stat(p);
  const request={file,bytes:0};requests.push(request);
  return {ok:true,status:200,
   get body(){
    const stream=createReadStream(p,{signal});
    stream.on('data',chunk=>{request.bytes+=chunk.length;});
    return Readable.toWeb(stream);
   },
   async arrayBuffer(){const b=await fs.readFile(p,{signal});request.bytes+=b.byteLength;assert.equal(b.byteLength,stat.size);return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);}
  };
 }
});
const config=new vm.SyntheticModule(['nativeStageBuild'],function(){this.setExport('nativeStageBuild',{prebuilt:{baseURL:'/native-prebuilt/',stages:{[id]:{bytes:recordBytes.length,stageSha256:pinned[1]}}}});},{context});
const format=new vm.SourceTextModule(await fs.readFile(path.join(runtime,'prebuilt-format.mjs'),'utf8'),{context});
const loader=new vm.SourceTextModule(await fs.readFile(path.join(runtime,'prebuilt-load.mjs'),'utf8'),{context});
await loader.link(s=>s==='./prebuilt-format.mjs'?format:s==='./build-config.mjs'?config:assert.fail('unexpected dependency '+s));await loader.evaluate();
const run=async(displayOnly)=>{
 requests=[];const start=performance.now();
 const data=await loader.namespace.loadPrebuiltSource(id,new AbortController().signal,{displayOnly});
 const ms=performance.now()-start;
 const expected=['stage.json',...(displayOnly?display:all)].sort();
 assert.deepEqual(requests.map(r=>r.file).sort(),expected);
 assert.equal(requests.reduce((n,r)=>n+r.bytes,0),bytes(displayOnly?display:all));
 assert.equal(data.vertices.constructor,Float32Array);assert.equal(data.indices.constructor,Uint32Array);
 const digest=arr=>hash(Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength));
 if(displayOnly){for(const key of names.filter(k=>!['vertices','indices'].includes(k)))assert.equal(key in data,false,key);assert.equal(data.manifest.faces,null);}
 else assert.equal(data.manifest.faces.length,record.manifest.prebuiltFaces);
 return {ms,bytes:requests.reduce((n,r)=>n+r.bytes,0),requests:requests.length,vertices:digest(data.vertices),indices:digest(data.indices)};
};
const rows=[];
for(let i=0;i<7;i++){const pair=i%2===0?[false,true]:[true,false], row={};for(const mode of pair)row[mode?'candidate':'reference']=await run(mode);
 assert.equal(row.reference.vertices,row.candidate.vertices);assert.equal(row.reference.indices,row.candidate.indices);
 assert(row.candidate.bytes<row.reference.bytes);rows.push(row);}
const median=a=>a.toSorted((x,y)=>x-y)[Math.floor(a.length/2)];
const result={stage:id,productionAdmitted,admission:{stale:admission.stale,missing:admission.missing,currentConverter:admission.converter.sha256,recordConverter:record.converter?.sha256},measurement:'real pinned LFS bytes, local file stream + SHA256 + decode, alternating order; not browser/network/FPS',pairs:rows,referenceBytes:rows[0].reference.bytes,candidateBytes:rows[0].candidate.bytes,savedBytes:rows[0].reference.bytes-rows[0].candidate.bytes,referenceRequests:rows[0].reference.requests,candidateRequests:rows[0].candidate.requests,referenceMedianMs:median(rows.map(r=>r.reference.ms)),candidateMedianMs:median(rows.map(r=>r.candidate.ms))};
console.log('NATIVE_DISPLAY_RELOAD_AB '+JSON.stringify(result));await fs.writeFile('native-display-reload-ab.json',JSON.stringify(result,null,2)+'\n');
