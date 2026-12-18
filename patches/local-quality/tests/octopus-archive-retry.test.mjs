import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
const fixed='../../../inkwave-public/src/game/octoling-swim.js';
const shape={position:[0,0,0,1,0,0,0,1,0],normal:[0,0,1,0,0,1,0,0,1],uv:[0,0,1,0,0,1]};
function scenario(file,{codes=[200],failFirstTexture=false,configured=true,firstBodyError=false,malformedBody=false}={}){
 const code=fs.readFileSync(new URL(file,import.meta.url),'utf8').replace(/^import .*\n/gm,'').replace(/^export /gm,'');
 let now=0,calls=0,imageCalls=0,geometryDisposals=0,textureDisposals=0;
 const warnings=[];
 class BufferGeometry {
  setAttribute(){}
  computeBoundingSphere(){}
  dispose(){geometryDisposals++;}
 }
 class TextureLoader {
  async loadAsync() {
   imageCalls++;
   if(failFirstTexture&&imageCalls===2)throw new Error('transient image failure');
   return {dispose(){textureDisposals++;}};
  }
 }
 const T={BufferGeometry,Float32BufferAttribute:class{},TextureLoader,SRGBColorSpace:'srgb',NoColorSpace:'none'};
 const window={location:{href:'https://example.test/game',origin:'https://example.test'}};
 const fetch=async()=>{
  const i=calls++,status=codes[Math.min(i,codes.length-1)];
  if(i===0&&firstBodyError) return new Response(new ReadableStream({
    start(controller){controller.enqueue(new TextEncoder().encode('{"body":'));controller.error(new TypeError('connection closed during response body'));}
  }),{status});
  return new Response(malformedBody?'{"body":':JSON.stringify({body:shape,eyes:shape}),{status});
 };
 const f=new Function('T','window','fetch','configuredLocalOctopusDirectory','performance','console',code+'\nreturn {request:requestLocalOctopusAsset,retryAt:typeof localOctopusAssetRetryAt==="function"?localOctopusAssetRetryAt:()=>null};');
 const api=f(T,window,fetch,()=>configured?'https://example.test/pack/':null,{now:()=>now},{warn(...args){warnings.push(args);}});
 return {...api, advance(ms){now+=ms;}, get results(){return {calls,imageCalls,geometryDisposals,textureDisposals,warnings:warnings.length};}};
}
test('an unavailable Octopus pack retries only on demand and shares one flight', async () => {
 const run=scenario(fixed,{codes:[503,200]});
 const first=run.request();
 assert.equal(run.request(),first);
 assert.equal(await first,null);
 assert.equal(run.results.calls,1);
 run.advance(1100);
 assert.equal(run.request(),null);
 run.advance(4000);
 assert.equal(run.results.calls,1,'waiting cannot start a network request');
 const next=run.request();
 assert.equal(run.request(),next);
 const asset=await next;
 assert.equal(asset.kind,'octopus-archive');
 assert.equal(await run.request(),asset);
 assert.equal(run.results.calls,2);
});

test('the archive loader does not request missing stock assets or hot-loop on errors', async () => {
 const missing=scenario(fixed,{codes:[404]});
 assert.equal(await missing.request(),null);
 missing.advance(1e6);
 assert.equal(missing.request(),null);
 assert.equal(missing.results.calls,1);
 assert.equal(missing.retryAt(),Infinity);
 const unavailable=scenario(fixed,{codes:[503]});
 let total=0;
 for(const delay of [1200,2400,4800,9600,19200,30000,30000]){
   assert.equal(await unavailable.request(),null);
   assert.equal(unavailable.retryAt(),total+delay);
   unavailable.advance(delay-1);
   assert.equal(unavailable.request(),null);
   unavailable.advance(1);
   total+=delay;
 }
 assert.equal(unavailable.results.calls,7);
 assert.equal(unavailable.results.warnings,1);
 const absent=scenario(fixed,{configured:false});
 assert.equal(absent.request(),null);
 assert.equal(absent.results.calls,0);
});

test('failed texture loads release partial assets before retrying', async () => {
 const run=scenario(fixed,{failFirstTexture:true});
 assert.equal(await run.request(),null);
 assert.deepEqual(run.results,{calls:1,imageCalls:5,geometryDisposals:2,textureDisposals:4,warnings:1});
 run.advance(1300);
 assert.equal((await run.request()).kind,'octopus-archive');
 assert.deepEqual(run.results,{calls:2,imageCalls:10,geometryDisposals:2,textureDisposals:4,warnings:1});
});

test('a dropped response body retries, but completely received invalid JSON does not', async () => {
 const dropped=scenario(fixed,{firstBodyError:true});
 assert.equal(await dropped.request(),null);
 assert.equal(dropped.results.calls,1);
 dropped.advance(1200);
 assert.equal((await dropped.request())?.kind,'octopus-archive');
 assert.equal(dropped.results.calls,2);

 const malformed=scenario(fixed,{malformedBody:true});
 assert.equal(await malformed.request(),null);
 malformed.advance(1e6);
 assert.equal(malformed.request(),null);
 assert.equal(malformed.results.calls,1);
 assert.equal(malformed.retryAt(),Infinity);
});
