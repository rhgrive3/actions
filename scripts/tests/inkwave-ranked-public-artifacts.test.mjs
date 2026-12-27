import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {observeRankedBoot,recoverableRankedEdge503} from '../lib/ranked-boot-diagnostics.mjs';

const url='https://rhgrive3.github.io/actions/?relay=fixture';
const revision='b'.repeat(64), version=`_versions/${revision}/`, base=new URL(version,url).href;
const ctx=`${version}src/core/ctx.js`, entry=`${version}patches/loading-cache/runtime/startup.mjs`;
const body={ 'index.html':'<!doctype html><title>Fixture B</title>', [ctx]:'export const G={};', [entry]:'export const loaded=true;' };
const artifacts=Object.fromEntries(Object.entries(body).map(([path,content])=>[path,createHash('sha256').update(content).digest('hex')]));
const options={artifacts,publicRevision:revision};

function runPage({actualBase=base,context=true,main=body['index.html'],entryBytes=body[entry],entryPath=entry,entryStatus=200,docStatus=200,entryType='script'}={}){
  const page=new EventEmitter(),receipt={revision,context:0,inputHash:'input',contentHash:'content'};
  page.evaluate=async()=>actualBase;
  page.waitForFunction=async()=>({jsonValue:async()=>({ready:true}),dispose:async()=>{}});
  const send=(path,resourceType,bytes,status=200,headers={})=>page.emit('response',{
    request:()=>({resourceType:()=>resourceType}),url:()=>new URL(path,url).href,
    status:()=>status,headers:()=>headers,body:async()=>Buffer.from(await bytes)
  });
  const start=async()=>{
    if(main!==false)send('./','document',main,docStatus);
    if(context)send(ctx,'script',body[ctx]);
    if(entryBytes!==false)send(entryPath,entryType,entryBytes,entryStatus);
    send('neighbour.png','image','irrelevant');
  };
  return {page,receipt,start,send,run:()=>observeRankedBoot(page,url,receipt,start,options)};
}

test('the production boot attests the actual document and executing scripts',async()=>{
  const p=runPage();await p.run();
  assert.equal(p.receipt.status,'ready');
  assert.equal(p.receipt.verifiedBoot.baseURI,base);
  assert.deepEqual(p.receipt.verifiedBoot.artifacts.map(a=>a.file),[entry,ctx,'index.html'].sort((a,b)=>a.localeCompare(b)));
  assert.equal(p.page.listenerCount('response'),0);
});

test('valid manifest and 200 cannot hide old bytes, paths, base or missing witness',async()=>{
  for(const [fixture,pattern] of [
    [{main:'<!doctype html><title>Fixture A</title>'},/byte mismatch: index.html/],
    [{entryBytes:'import "./old.js";'},/byte mismatch:.*startup/],
    [{entryPath:entry.replace(revision,'a'.repeat(64))},/not from the expected revision/],
    [{actualBase:base.replace(revision,'a'.repeat(64))},/document base/],
    [{context:false},/Missing verified.*ctx.js/],[{main:false},/Missing verified.*index.html/],
    [{entryBytes:false},/Missing verified.*startup.mjs/],[{entryType:'document'},/Missing verified.*startup.mjs/],
  ]){
    const p=runPage(fixture);await assert.rejects(p.run(),pattern);
    assert.equal(p.receipt.status,'failed');assert.equal(p.receipt.verifiedBoot,undefined);
    assert.equal(p.page.listenerCount('response'),0);
  }
});

test('203/206 and bodyless 304 cannot attest public HTML or scripts',async()=>{
  for(const status of [203,206,304]){
    for(const shape of [{docStatus:status},{entryStatus:status}]){
      const p=runPage(shape);
      await assert.rejects(p.run(),new RegExp('Unsupported public boot HTTP '+status));
      assert.equal(p.receipt.failures[0].kind,'public-identity');
      assert.equal(p.receipt.verifiedBoot,undefined);
      assert(!recoverableRankedEdge503(p.receipt,{url,revision,inputHash:'input',contentHash:'content'},artifacts));
    }
  }
});

test('ready state waits for queued browser response bytes and fails unreadable bodies',async()=>{
  let finish;
  const p=runPage({entryBytes:new Promise(resolve=>{finish=resolve;})});
  const during=p.run();await new Promise(resolve=>setImmediate(resolve));assert.equal(p.receipt.status,'starting');
  finish(body[entry]);await during;assert.equal(p.receipt.status,'ready');
  const q=runPage({entryBytes:{then:(_,reject)=>reject(new Error('browser body unavailable'))}});
  await assert.rejects(q.run(),/browser body unavailable/);
});

test('the bounded revision-specific 503 retry remains eligible, malformed identity is not',async()=>{
  const p=runPage();
  await assert.rejects(observeRankedBoot(p.page,url,p.receipt,async()=>p.send(entry,'script','CDN',503,{server:'Varnish','x-cache':'MISS'}),options),/critical-http: 503/);
  const identity={url,revision,inputHash:'input',contentHash:'content'};
  assert(recoverableRankedEdge503(p.receipt,identity,artifacts));
  assert(!recoverableRankedEdge503(p.receipt,{...identity,revision:'a'.repeat(64)},artifacts));
});
