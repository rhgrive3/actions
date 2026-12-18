import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../../',import.meta.url)),f=path.join(root,'patches/splatoon3/runtime/s3-projectile-shapes.mjs'),before=JSON.parse(fs.readFileSync(new URL('./fixtures/queue-world-shot-body-before-20261029.json',import.meta.url))).source;
async function load(old){const context=vm.createContext({console}),cache=new Map();function mod(file){if(cache.has(file))return cache.get(file);const m=new vm.SourceTextModule(fs.readFileSync(file,'utf8'),{context,identifier:file});cache.set(file,m);return m;}const current=fs.readFileSync(f,'utf8');if(old){const extract=source=>{const start=source.indexOf('export function bodyParams(');const end=source.indexOf('\n}\n',start);assert.ok(start>=0&&end>start,'historical bodyParams boundary');return source.slice(start,end+2);};const baseline=extract(before);const live=extract(current);assert.notEqual(live,baseline,'historical implementation must differ');const historical=current.replace(live,baseline);cache.set(f,new vm.SourceTextModule(historical,{context,identifier:f}));}const m=mod(f);await m.link((s,p)=>mod(s==='three'?path.join(root,'inkwave-public/vendor/three/build/three.module.js'):path.resolve(path.dirname(p.identifier),s)));await m.evaluate();return m.namespace;}
// Shot attachment was introduced by the reviewed Dualies body owner. The
// frozen body still owns all four geometric outputs, so keep that full
// equality and independently assert only the new field, including reused out
// objects, zero/NaN/infinite speed and the tolerance at the reel-off point.
import {shotTailFrames} from '../../splatoon3/runtime/weapons-fidelity.mjs';
test('actual shooter body parameters retain every age/radius/travel output at grown threshold',async()=>{
 const [old,live]=await Promise.all([load(true),load(false)]);
 for(const age of[-Infinity,-1,-0,0,.001,.04999999999999999,.05,.05000000000000001,.1,1,Infinity,NaN])
 for(const vis of[0,.01,.1,1,NaN])for(const speed of[0,1,100,Infinity,NaN])for(const catalog of[null,{}]){
  const p={age,vis,catalog,size:.2,pos:{},start:{distanceTo:()=>.5}};
  const {attached,...body}=live.bodyParams(p,'shot',speed);
  assert.deepEqual(structuredClone(body),structuredClone(old.bodyParams(p,'shot',speed)));
  assert.equal(attached,.5<=speed*shotTailFrames(p)/60+1e-6);
 }
 const p={age:.05,vis:1,catalog:null,size:.2,pos:{}};
 const reach=shotTailFrames(p);
 const out={attached:'stale'};
 for(const [travel,expected] of [[reach-1e-5,true],[reach,true],[reach+5e-7,true],[reach+2e-6,false],[Infinity,false]]){
  p.start={distanceTo:()=>travel};
  assert.equal(live.bodyParams(p,'shot',60,out),out);
  assert.equal(out.attached,expected);
 }
 out.attached=true;
 assert.equal(live.bodyParams(p,'pellet',60,out).attached,false);
});
