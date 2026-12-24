import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash,webcrypto} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {pagesStageDelivery} from '../../../scripts/lib/inkwave-native-stages.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const array=(file,type)=>({type,length:1,chunks:[{file,bytes:4,sha256:sha(chunk)}]});
const chunk=Buffer.from([0,0,0,0]);
const id='staged-fixture', record={schema:2,id,sourceRecipe:'verified-native',
  manifest:{id,faces:[],prebuiltFaces:0,prebuiltTextures:{legacy:{normal:{pack:'details.bin'}}},prebuiltTexturePacks:[{file:'details.bin'}]},
  arrays:{vertices:array('vertices.bin','Float32Array'),indices:array('indices.bin','Uint32Array')},
  extra:{placedObjects:{preserve:true},integrity:{legacy:{gitSha1:'f'.repeat(40),bytes:128}}}};
const raw=Buffer.from(JSON.stringify(record)),original={bytes:raw.length,stageSha256:sha(raw),placedGeometry:true};

async function fixture(entry,stage,body=chunk){
 const context=vm.createContext({AbortController,DOMException,URL,TextDecoder,DecompressionStream,
   location:{href:'https://test.invalid/'},crypto:webcrypto,fetch:async url=>new Response(url.endsWith('stage.json')?stage:
     url.endsWith('.deflate')?deflateSync(body):body)});
 const loader=new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/prebuilt-load.mjs',import.meta.url),'utf8'),{context});
 const stub=values=>new vm.SyntheticModule(Object.keys(values),function(){for(const [name,v] of Object.entries(values))this.setExport(name,v);},{context});
 await loader.link(name=>name==='./build-config.mjs'?stub({nativeStageBuild:{prebuilt:{baseURL:'/stages/',deflateArrays:true,stages:{[id]:entry}}}}):
  name==='./prebuilt-format.mjs'?stub({PREBUILT_SCHEMA:2,unpackFacesAsync(){throw Error('unused');}}):
  stub({rememberTurfPack(){throw Error('unused');},validTurfPack(){throw Error('unused');}}));
 await loader.evaluate();
 return opts=>loader.namespace.loadPrebuiltSource(id,undefined,opts);
}

test('Pages delivers a separately authenticated record without losing canonical stage identity on full or display-only loads',async()=>{
 const {data,identity}=pagesStageDelivery(raw,original), entry={...original,...identity};
 assert.equal(identity.sourceStageSha256,sha(raw));
 assert.equal(identity.stageSha256,sha(data));
 assert.notEqual(identity.stageSha256,identity.sourceStageSha256);
 assert.deepEqual(JSON.parse(data).arrays,record.arrays);
 const load=await fixture(entry,data);
 for(const displayOnly of [false,true]){
  const payload=await load({displayOnly});
  assert.equal(payload.sourceMetrics.stageSha256,identity.stageSha256);
  assert.equal(payload.sourceMetrics.sourceStageSha256,identity.sourceStageSha256);
  assert.equal(payload.vertices.length,1);
 }
 const unplaced=await fixture({...entry,placedGeometry:false},data);
 assert.equal((await unplaced()).sourceMetrics.sourceStageSha256,identity.stageSha256);
 const invalidOrigin=await fixture({...entry,sourceStageSha256:'malformed'},data);
 assert.equal((await invalidOrigin()).sourceMetrics.sourceStageSha256,identity.stageSha256);
 const rawLoad=await fixture(original,raw);
 assert.equal((await rawLoad()).sourceMetrics.sourceStageSha256,identity.sourceStageSha256);
});

test('neither the canonical nor served record nor an array can bypass byte authentication',async()=>{
 const fresh=Buffer.from(raw);fresh[0]^=1;
 assert.throws(()=>pagesStageDelivery(fresh,original),/Unverified canonical stage/);
 const {data,identity}=pagesStageDelivery(raw,original),entry={...original,...identity};
 const altered=Buffer.from(data);altered[0]^=1;
 const wrongBytes=await fixture(entry,altered);
 await assert.rejects(wrongBytes(),/integrity mismatch: .*stage\.json/);
 const wrongHash=await fixture({...entry,stageSha256:entry.sourceStageSha256},data);
 await assert.rejects(wrongHash({displayOnly:true}),/integrity mismatch: .*stage\.json/);
 const wrongArray=await fixture(entry,data,Buffer.from([1,0,0,0]));
 await assert.rejects(wrongArray(),/integrity mismatch: .*\.bin/);
});
