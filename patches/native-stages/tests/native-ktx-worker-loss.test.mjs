import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';

const ROOT=new URL('../../../',import.meta.url);
const source=(path)=>readFileSync(new URL(path,ROOT),'utf8');
const loaderSource=source('inkwave-public/vendor/three/jsm/loaders/KTX2Loader.js');
const poolSource=source('inkwave-public/vendor/three/jsm/utils/WorkerPool.js');
const nativeSource=source('patches/native-stages/runtime/native-load.mjs');
const importNames=(code,spec)=>[...code.matchAll(/import\s*\{([^{}]+)\}\s*from\s*'([^']+)'/g)]
 .find(match=>match[2]===spec)[1].split(',').map(name=>name.trim()).filter(Boolean);

async function run(mode){
 const controller=new AbortController();
 const stats={started:0,terminated:0,png:0,packs:0,workers:[]};
 class WorkerDouble extends EventTarget {
  constructor(){super();stats.workers.push(this);}
  postMessage(msg){
   if(msg.type!=='transcode')return;
   const n=++stats.started;
   setImmediate(()=>{
    if(mode==='ok'||(mode==='mixed'||mode==='rgba-error')&&n===1){
     const rgba=mode==='rgba-error',width=rgba?3:4,height=rgba?2:4;
     this.dispatchEvent(new MessageEvent('message',{data:{type:'transcode',data:{
      faces:[{mipmaps:[{width,height,data:new Uint8Array(16)}]}],width,height,format:rgba?three.RGBA_BPTC_Format:12345,type:1,dfdFlags:0
     }}}));
    }else if(n===(mode==='mixed'||mode==='rgba-error'?2:1)){
     if(mode==='abort')controller.abort();
     const type=mode==='messageerror'?'messageerror':'error';
     this.dispatchEvent(new Event(type));
     this.dispatchEvent(new Event(type)); // a repeat cannot dispose or reject twice
    }
   });
  }
  terminate(){stats.terminated++;}
 }
 class Texture extends EventTarget {
  constructor(image){super();this.image=image;}
  dispose(){this.dispatchEvent(new Event('dispose'));}
 }
 class CompressedTexture extends Texture {
  constructor(mipmaps,width,height,format){
   super({width,height});this.mipmaps=mipmaps;this.format=format;this.isCompressedTexture=true;
  }
 }
 class FileLoader {
  setPath(){return this;} setWithCredentials(){return this;} setResponseType(){return this;}
  loadAsync(path){return Promise.resolve(path.endsWith('.js')?'':new ArrayBuffer(0));}
 }
 function constants(names){return Object.fromEntries(names.map((name,i)=>[name,i+1]));}
 const three={...constants(importNames(loaderSource,'three')),Texture,CompressedTexture,FileLoader,
  Loader:class {},RepeatWrapping:1};
 const parsers=constants(importNames(loaderSource,'../libs/ktx-parse.module.js'));
 parsers.read=()=>({vkFormat:parsers.VK_FORMAT_UNDEFINED,
  dataFormatDescriptor:[{colorModel:0,colorPrimaries:0,transferFunction:0}],faceCount:1,layerCount:1});
 const png=new Uint8Array(26);
 const pin={bytes:png.byteLength,sha256:createHash('sha256').update(png).digest('hex')};
 const context=vm.createContext({AbortController,Blob,DOMException,URL,Worker:WorkerDouble,crypto:webcrypto,
  Response,ArrayBuffer,Uint8Array,DataView,console:{warn(){}},document:{baseURI:'https://fixture.invalid/'},
  fetch:async()=>{stats.png++;return new Response(png);},
  createImageBitmap:async()=>({width:4,height:4,close() {}}),
 });
 const mock=(values)=>new vm.SyntheticModule(Object.keys(values),function(){
  for(const [k,v] of Object.entries(values))this.setExport(k,v);
 },{context});
 const module=(code,opts={})=>new vm.SourceTextModule(code,{context,...opts});
 const pool=module(poolSource);await pool.link(()=>assert.fail('unused import'));
 const ktx=module(loaderSource,{initializeImportMeta(meta){meta.url='https://fixture.invalid/vendor/three/jsm/loaders/KTX2Loader.js';}});const ktxDeps={three:mock(three),'../utils/WorkerPool.js':pool,
  '../libs/ktx-parse.module.js':mock(parsers),'../libs/zstddec.module.js':mock({ZSTDDecoder:class {}}),
  '../math/ColorSpaces.js':mock({DisplayP3ColorSpace:'p3',LinearDisplayP3ColorSpace:'p3-linear'})};
 await ktx.link(spec=>{assert(ktxDeps[spec],spec);return ktxDeps[spec];});await ktx.evaluate();
 // Exercise simultaneous queued and running requests, while retaining the
 // shipped KTX2Loader parse(), init(), _createTexture() and real WorkerPool.
 class OneWorkerLoader extends ktx.namespace.KTX2Loader {
  constructor(){super();this.setWorkerLimit(1);}
 }
 const dynamic={'../../../vendor/three/jsm/loaders/KTX2Loader.js':mock({KTX2Loader:OneWorkerLoader}),
  './prebuilt-load.mjs':mock({fetchVerified:async()=>{stats.packs++;return new ArrayBuffer(144);}})};
 for(const m of Object.values(dynamic)){await m.link(()=>assert.fail('unused import'));await m.evaluate();}
 const native=module(nativeSource,{importModuleDynamically:spec=>{assert(dynamic[spec],spec);return dynamic[spec];}});
 const nativeDeps={three:mock(three),'./registry.mjs':mock({nativeStageURL:(_,f)=>'https://fixture.invalid/'+f}),
  './build-config.mjs':mock({nativeStageBuild:{mode:'prepared'}}),'./source-data.mjs':mock({loadBrowserSource:()=>{}}),
  './source-cache.mjs':mock({sourceBytes:()=>{}})};
 await native.link(spec=>{assert(nativeDeps[spec],spec);return nativeDeps[spec];});await native.evaluate();
 const files=mode==='rgba-error'?['a.png']:['a.png','b.png','c.png'],md=Object.fromEntries(files.map(f=>[f,{albedo:f}]));
 const data={integrity:Object.fromEntries(files.map(f=>[f,pin])),manifest:{materials:md,
  prebuiltTextures:Object.fromEntries(files.map((f,i)=>[f,{albedo:{pack:'pack',offset:i*48,bytes:48,width:mode==='rgba-error'?6:4,height:4}}])),
  prebuiltTexturePacks:[{file:'pack'}]}};
 const renderer={extensions:{has:()=>false},capabilities:{getMaxAnisotropy:()=>1}};
 let handle;
 try{
  const loading=native.namespace.loadNativeTextures('fixture',data,renderer,'high',controller.signal,mode==='rgba-error'?4:512);
  const watchdog=new Promise((_,reject)=>{handle=setTimeout(()=>reject(Error('Worker left KTX2 parse pending')),1000);});
  if(mode==='abort')await assert.rejects(Promise.race([loading,watchdog]),{name:'AbortError'});
  else {
   const textures=await Promise.race([loading,watchdog]);
   assert.deepEqual([...textures.keys()].sort(),files);
   assert.equal([...textures.values()].filter(value=>value.isCompressedTexture).length,mode==='ok'?3:mode==='mixed'?1:0);
  }
 }finally{clearTimeout(handle);native.namespace.releaseNativeTextureWorkers(renderer,false);}
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual([stats.started,stats.terminated,stats.png,stats.packs],
  mode==='ok'?[3,1,0,1]:mode==='abort'?[1,1,0,1]:mode==='mixed'?[2,1,2,1]:mode==='rgba-error'?[2,2,1,1]:[1,1,3,1]);
}
for(const mode of ['ok','error','messageerror','abort','mixed','rgba-error'])
 test('native KTX2 worker terminal handling: '+mode,()=>run(mode));
