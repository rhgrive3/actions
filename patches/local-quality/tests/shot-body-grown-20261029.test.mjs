import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../../',import.meta.url)),f=path.join(root,'patches/splatoon3/runtime/s3-projectile-shapes.mjs'),before=JSON.parse(fs.readFileSync(new URL('./fixtures/queue-world-shot-body-before-20261029.json',import.meta.url))).source;
async function load(old){const context=vm.createContext({console}),cache=new Map();function mod(file){if(cache.has(file))return cache.get(file);const m=new vm.SourceTextModule(fs.readFileSync(file,'utf8'),{context,identifier:file});cache.set(file,m);return m;}const current=fs.readFileSync(f,'utf8');if(old){const extract=source=>{const start=source.indexOf('export function bodyParams(');const end=source.indexOf('\n}\n',start);assert.ok(start>=0&&end>start,'historical bodyParams boundary');return source.slice(start,end+2);};const baseline=extract(before);const live=extract(current);assert.notEqual(live,baseline,'historical implementation must differ');const historical=current.replace(live,baseline);cache.set(f,new vm.SourceTextModule(historical,{context,identifier:f}));}const m=mod(f);await m.link((s,p)=>mod(s==='three'?path.join(root,'inkwave-public/vendor/three/build/three.module.js'):path.resolve(path.dirname(p.identifier),s)));await m.evaluate();return m.namespace;}
// The Shooter branch intentionally left this frozen body on 2026-12-23 (three
// frame path tail, full width from the first frame); its own contract lives in
// splatoon3/tests/s3-projectile-shapes.test.mjs. The Brella pellet left it on
// 2026-12-26 (full-width streak from the first frame); same test file.
test('arrow body parameters retain every age/radius/travel output',async()=>{
 const [old,live]=await Promise.all([load(true),load(false)]);
 for(const kind of['arrow'])
 for(const age of[-Infinity,-1,-0,0,.001,.04999999999999999,.05,.05000000000000001,.1,1,Infinity,NaN])
 for(const size of[0,.01,.1,1,NaN])for(const speed of[0,1,100,Infinity,NaN])for(const catalog of[null,{},{stuck:true}]){
  const p={age,vis:.1,catalog,size,pos:{},start:{distanceTo:()=>.5}};
  const {attached,...body}=live.bodyParams(p,kind,speed);
  assert.deepEqual(structuredClone(body),structuredClone(old.bodyParams(p,kind,speed)));
  assert.equal(attached,false);
 }
});
test('a Shooter rod never uses the current speed and stays finite for degenerate ages',async()=>{
 const live=await load(false),at={x:0,y:0,z:0},p={vis:.1,catalog:null,start:at,pos:{x:0,y:0,z:4}};
 for(const age of[-1,0,.001,.05,.1,1])for(const speed of[0,1,NaN,Infinity]){
  p.age=age;const out={attached:'stale'};assert.equal(live.bodyParams(p,'shot',speed,out),out);
  assert.equal(out.attached,age<=.05);assert.equal(out.R,.1);assert.equal(out.rag,0);
  assert.ok(Number.isFinite(out.L)&&out.L>=0&&out.L*out.R<=4);
 }
});
