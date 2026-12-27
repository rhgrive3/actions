#!/usr/bin/env node
// Actual Chromium / CacheStorage; same-body assets must keep the requested
// revision as their base for modules, styles and classic Workers.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import {gzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {observeRankedBoot} from './lib/ranked-boot-diagnostics.mjs';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const template=fs.readFileSync(new URL('../patches/loading-cache/sw.js',import.meta.url),'utf8');
const digest=body=>createHash('sha256').update(body).digest('hex');
const describe=body=>[Buffer.byteLength(body),digest(body)];
const assets=value=>({
  'entry.mjs':'import {value} from "./dep.mjs"; export {value}; export const url=import.meta.url;',
  'dep.mjs':`export const value="${value}";`,
  'entry.css':'@import "./dep.css";',
  'dep.css':`body { color: ${value==='A' ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 255)'}; }`,
  'entry-worker.js':'importScripts("./dep-worker.js"); postMessage([self.revisionValue,self.location.href]);',
  'dep-worker.js':`self.revisionValue="${value}";`
});
const version=value=>{
  const revision=value.toLowerCase().repeat(64),bodies=assets(value);
  const html=`<!doctype html><meta charset="utf-8"><base href="./_versions/${revision}/"><body>${value}</body>`;
  const [bytes,sha256]=describe(html);
  const config={revision,index:{bytes,sha256},precache:Object.keys(bodies),
    assets:Object.fromEntries(Object.entries(bodies).map(([file,body])=>[file,describe(body)])),
    declaredBytes:bytes+Object.values(bodies).reduce((sum,body)=>sum+Buffer.byteLength(body),0)};
  return {revision,bodies,html,worker:template.replace('/*__INKWAVE_CACHE_BUILD__*/ null',JSON.stringify(config))};
};
const a=version('A'),b=version('B');
const checkScope='/attest/',checkPrefix='_versions/'+b.revision+'/',startupPath=checkPrefix+'patches/loading-cache/runtime/startup.mjs';
const startupBody=marker=>`globalThis.fixtureStartup="${marker}";`;
const contextPath=checkPrefix+'src/core/ctx.js',contextBody='export const G={mode:"menu",game:{menus:{}},s3:{installed:true}};';
const checkHTML=missing=>`<!doctype html><meta charset="utf-8"><base href="./${checkPrefix}">${missing?'':'<script type="module" src="./patches/loading-cache/runtime/startup.mjs"></script>'}<body>Public identity fixture</body>`;
let checkCase;
let served=a,offline=false,browser;
const requests=[];
const server=http.createServer((req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  requests.push(path);
  if(path.startsWith(checkScope)){
    const relative=path.slice(checkScope.length);
    if(!relative){res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});res.end(checkHTML(checkCase.missing));return;}
    if(relative===startupPath){
      const body=startupBody(checkCase.marker);
      const headers={'content-type':'text/javascript','cache-control':'no-store'};
      if(checkCase.status===206)headers['content-range']=`bytes 0-${Buffer.byteLength(body)-1}/${Buffer.byteLength(body)}`;
      res.writeHead(checkCase.status,headers);res.end(body);return;
    }
    if(relative===contextPath){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(contextBody);return;}
    res.writeHead(404);res.end();return;
  }
  if(offline){res.writeHead(503);res.end();return;}
  let body,type;
  if(path==='/'||path==='/index.html'){body=served.html;type='text/html';}
  if(path==='/sw.js'){body=served.worker;type='text/javascript';}
  for(const fixture of [a,b]){
    const prefix='/_versions/'+fixture.revision+'/';
    if(!path.startsWith(prefix))continue;
    const file=path.slice(prefix.length);
    if(Object.hasOwn(fixture.bodies,file)){
      body=fixture.bodies[file];type=file.endsWith('.css')?'text/css':'text/javascript';
    }
  }
  if(body===undefined){res.writeHead(404);res.end();return;}
  const headers={'content-type':type,'cache-control':'no-store'};
  if(path.endsWith('/entry.mjs')){
    // The verified input is the decoded body even when HTTP transmitted gzip.
    body=gzipSync(body);headers['content-encoding']='gzip';headers['content-length']=body.length;
  }
  res.writeHead(200,headers);res.end(body);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
async function waitRevision(page,revision,allowWaiting=false){
  const deadline=Date.now()+15000;
  do{
    const ready=await page.evaluate(async({revision,allowWaiting})=>{
      const worker=(allowWaiting&&(await navigator.serviceWorker.getRegistration())?.waiting)||navigator.serviceWorker.controller;
      if(!worker)return false;
      return await new Promise(resolve=>{
        const {port1,port2}=new MessageChannel();
        const timer=setTimeout(()=>{port1.close();resolve(false);},500);
        port1.onmessage=event=>{clearTimeout(timer);port1.close();resolve(event.data.revision===revision&&event.data.offlineReady===true);};
        worker.postMessage({type:'INKWAVE_CACHE_STATUS'},[port2]);
      });
    },{revision,allowWaiting});
    if(ready)return;
    await new Promise(resolve=>setTimeout(resolve,100));
  }while(Date.now()<deadline);
  throw new Error('Fixture Service Worker revision did not become offline-ready: '+revision);
}
async function open(context){
  const page=await context.newPage();
  await page.goto(origin);
  return page;
}
async function install(page,fixture){
  await page.evaluate(()=>navigator.serviceWorker.register('/sw.js'));
  await waitRevision(page,fixture.revision);
  await page.reload();
}
async function probe(page,fixture,value){
  const response=await page.evaluate(async()=>{
    const [entry,dep]=await Promise.all([import(new URL('entry.mjs',document.baseURI)),import(new URL('dep.mjs',document.baseURI))]);
    const link=document.createElement('link');link.rel='stylesheet';link.href='./entry.css';
    await new Promise((resolve,reject)=>{link.onload=resolve;link.onerror=reject;document.head.append(link);});
    const worker=new Worker('./entry-worker.js');
    try{
      const message=await new Promise((resolve,reject)=>{worker.onmessage=e=>resolve(e.data);worker.onerror=e=>reject(new Error(e.message));});
      return {value:entry.value,direct:dep.value,url:entry.url,worker:message,color:getComputedStyle(document.body).color};
    }finally{worker.terminate();}
  });
  const base=`${origin}/_versions/${fixture.revision}/`;
  assert.deepEqual(response,{value,direct:value,url:base+'entry.mjs',
    worker:[value,base+'entry-worker.js'],color:value==='A'?'rgb(255, 0, 0)':'rgb(0, 0, 255)'});
}
try{
  browser=await chromium.launch({headless:true,
    ...(process.env.INKWAVE_TEST_CHROMIUM ? {executablePath:process.env.INKWAVE_TEST_CHROMIUM} : {channel:'chromium'}),
    args:['--no-sandbox','--disable-dev-shm-usage']});
  const updated=await browser.newContext();
  try{
    await updated.route(url=>url.origin!==origin,route=>route.abort());
    let page=await open(updated);await install(page,a);await probe(page,a,'A');
    served=b;
    await page.evaluate(async()=>{await (await navigator.serviceWorker.getRegistration()).update();});
    await waitRevision(page,b.revision,true);
    // The old client closes before B takes control, as in an ordinary update.
    await page.close();page=await open(updated);
    await waitRevision(page,b.revision);
    await page.reload();await probe(page,b,'B');
    console.log('Updated A to B: online relative bases match revision B');
    offline=true;await updated.setOffline(true);
    await page.close();page=await open(updated);
    await waitRevision(page,b.revision);await probe(page,b,'B');
    console.log('Updated A to B: offline relative bases match revision B');
    for(const file of ['entry.mjs','entry.css','entry-worker.js'])
      assert.equal(requests.filter(request=>request===`/_versions/${b.revision}/${file}`).length,0,'verified body reused without a download');
    for(const file of ['dep.mjs','dep.css','dep-worker.js'])
      assert(requests.includes(`/_versions/${b.revision}/${file}`),'changed dependency downloaded');
  }finally{await updated.close();}
  served=b;offline=false;
  const fresh=await browser.newContext();
  try{
    await fresh.route(url=>url.origin!==origin,route=>route.abort());
    const page=await open(fresh);await install(page,b);await probe(page,b,'B');
    offline=true;await fresh.setOffline(true);await page.reload();await probe(page,b,'B');
    console.log('Fresh B: online and offline relative bases match revision B');
  }finally{await fresh.close();}
  // The same real page can reach ready with substituted startup content. An
  // ordinary successful boot is not a version receipt unless each delivered
  // startup response is attestable and the declared entry was actually seen.
  offline=false;
  for(const fixture of [
    {status:200,marker:'B'},
    {status:200,marker:'A',error:/byte mismatch.*startup/},
    {status:203,marker:'A',error:/Unsupported public boot HTTP 203/},
    {status:206,marker:'A',error:/Unsupported public boot HTTP 206/},
    {status:200,marker:null,missing:true,error:/Missing verified public boot artifact.*startup/}
  ]){
    checkCase=fixture;
    const context=await browser.newContext();
    try{
      await context.route(url=>url.origin!==origin,route=>route.abort());
      const page=await context.newPage(),cdp=await context.newCDPSession(page);
      await cdp.send('Network.enable');
      const receipt={},url=origin+checkScope;
      const artifacts={'index.html':digest(checkHTML(fixture.missing)),[startupPath]:digest(startupBody('B')),[contextPath]:digest(contextBody)};
      const operation=observeRankedBoot(page,url,receipt,async()=>{
        await page.goto(url,{waitUntil:'domcontentloaded'});
        await page.evaluate(async()=>{globalThis.RG=(await import(new URL('src/core/ctx.js',document.baseURI))).G;});
      },{artifacts,publicRevision:b.revision});
      if(fixture.error){
        await assert.rejects(operation,fixture.error);
        assert.equal(receipt.verifiedBoot,undefined);
      }else{
        await operation;
        assert.equal(receipt.status,'ready');
        assert(receipt.verifiedBoot.artifacts.some(row=>row.file===startupPath));
      }
      await page.waitForFunction(()=>globalThis.RG?.mode==='menu',null,{timeout:5000});
      assert.equal(await page.evaluate(()=>globalThis.fixtureStartup??null),fixture.marker);
      console.log('Public browser boot:',fixture.status,fixture.missing?'absent entry':fixture.marker,receipt.status);
    }finally{await context.close();}
  }
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
