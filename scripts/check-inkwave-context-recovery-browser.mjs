#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { observeStreamedMusic } from './lib/inkwave-streamed-music-diagnostics.mjs';
import { classifyRetiredMenuAudioAbort } from './lib/inkwave-browser-media-admission.mjs';
import { appendStartupProgress, boundedStartupArtifactRead, contextStartupMissing, installContextStartupProgress, readStartupProgressWithin } from './lib/inkwave-start-progress.mjs';
export { contextStartupMissing, installContextStartupProgress, readStartupProgressWithin } from './lib/inkwave-start-progress.mjs';

// Diagnostic-only; suitable for page.addInitScript serialization. No promise
// reactions are added: native fetch/read promises retain rejection observability.
export function installAudioRequestTrace(){
  const env=globalThis;if(env.__audioRequestTrace)return;
  const trace=env.__audioRequestTrace=[],signals=new WeakMap(),responses=new WeakMap(),streams=new WeakMap(),readers=new WeakMap(),byURL=new Map();
  const identities=new WeakMap();let nextIdentity=0;
  const identity=value=>value && (typeof value==='object'||typeof value==='function') ? (identities.get(value) || (identities.set(value,++nextIdentity),nextIdentity)) : null;
  env.__contextAudioOwnerSnapshot=()=>{
    const audio=env.RG?.audio,bank=audio?._weaponBank,pack=bank?.authorized,loader=audio?._realS3Loader,context=audio?.ctx;
    const cues=['shooter','combat:critical','combat:damage','combat:ink_focus_normal','combat:ink_focus_strong','combat:splat'];
    const loaded=pack?.loaded instanceof Map?[...pack.loaded.values()]:[];
    return {at:Date.now(),mono:env.performance?.now?.()??null,engine:identity(audio),context:identity(context),contextState:context?.state??null,
      bank:identity(bank),bankContext:identity(bank?.ctx),bankDisposed:bank?.disposed??null,loader:identity(loader),loaderBank:identity(loader?.bank),
      pack:identity(pack),generation:pack?.generation??null,pending:pack?.pending??null,loaderStatus:loader?.status??null,
      queuedKeys:loader?.inFlight instanceof Map?[...loader.inFlight.keys()].slice(0,128):[],loaderErrors:Array.isArray(loader?.errors)?loader.errors.slice(-16):[],
      packErrors:Array.isArray(pack?.errors)?pack.errors.slice(-16):[],
      cues:cues.map(id=>({id,declared:loader?.declares?.(id,'fire')??null,variants:loaded.filter(row=>row.id===id&&row.event==='fire').map(row=>({variant:row.variant,file:row.file,sha256:row.sha256??null}))}))};
  };
  const now=()=>({wall:Date.now(),mono:env.performance?.now?.()??null});
  const note=(event,row,extra={})=>{try{if(trace.length<512)trace.push({...now(),event,url:row?.url??null,id:row?.id??null,...extra});}catch{}};
  const errorInfo=e=>{try{return {name:String(e?.name??''),message:String(e?.message??e??'').slice(0,250)};}catch{return {name:'',message:'unavailable'};}};
  let serial=0;const nativeFetch=env.fetch;
  if(typeof nativeFetch==='function')env.fetch=function(input,options){
    const url=typeof input==='string'?input:(typeof env.URL==='function' && input instanceof env.URL ? input.href : ''),observe=/\/runtime\/audio\/s3-real\/[^/?#]+\.mp3(?:[?#]|$)/i.test(url);
    if(!observe||trace.length>=512)return Reflect.apply(nativeFetch,this,arguments);
    const row={url,id:++serial};let signal=null;
    try { const descriptor=options && Object.getOwnPropertyDescriptor(options,'signal'); if(descriptor && Object.hasOwn(descriptor,'value'))signal=descriptor.value; } catch {}
    note('fetch-start',row,{signal:!!signal});
    try { let candidates=byURL.get(url);if(!candidates)byURL.set(url,candidates=[]);candidates.push(row);
      if(signal){let set=signals.get(signal);if(!set){set=[];signals.set(signal,set);signal.addEventListener('abort',()=>{for(const item of set)note('signal-abort',item,{reason:errorInfo(signal.reason)});},{once:true});}set.push(row);}
    } catch { /* Observation must not alter fetch. */ }
    try{return Reflect.apply(nativeFetch,this,arguments);}catch(e){note('fetch-throw',row,{error:errorInfo(e)});throw e;}
  };
  // Match a browser Response to its URL without observing or replacing the
  // fetch promise. Concurrent identical URLs remain explicitly ambiguous.
  const responseProto=env.Response?.prototype,bodyDescriptor=responseProto&&Object.getOwnPropertyDescriptor(responseProto,'body');
  if(bodyDescriptor?.configurable&&typeof bodyDescriptor.get==='function')Object.defineProperty(responseProto,'body',{...bodyDescriptor,get(){
    const body=Reflect.apply(bodyDescriptor.get,this,[]);
    try{let row=responses.get(this);if(!row){const url=this.url,candidates=byURL.get(url);if(candidates?.length){row=candidates.length===1?candidates[0]:{url,id:null};if(candidates.length===1)byURL.delete(url);responses.set(this,row);note('body',row,{ambiguous:row.id===null});}}if(row&&body)streams.set(body,row);}catch{}
    return body;
  }});
  const ac=env.AbortController?.prototype,nativeAbort=ac?.abort;
  if(nativeAbort)ac.abort=function(...args){for(const row of signals.get(this.signal)||[])note('controller-abort',row,{stack:String(new Error().stack)});return Reflect.apply(nativeAbort,this,args);};
  const sp=env.ReadableStream?.prototype,nativeGetReader=sp?.getReader,nativeStreamCancel=sp?.cancel;
  if(nativeGetReader)sp.getReader=function(...args){const reader=Reflect.apply(nativeGetReader,this,args),row=streams.get(this);if(row){readers.set(reader,row);note('get-reader',row);}return reader;};
  if(nativeStreamCancel)sp.cancel=function(...args){const row=streams.get(this);if(row){row.cancelled=true;note('stream-cancel',row,{reason:errorInfo(args[0]),stack:String(new Error().stack)});}return Reflect.apply(nativeStreamCancel,this,args);};
  const rp=env.ReadableStreamDefaultReader?.prototype,nativeRead=rp?.read,nativeCancel=rp?.cancel,nativeRelease=rp?.releaseLock;
  if(nativeRead)rp.read=function(...args){const row=readers.get(this);if(row){row.readCalls=(row.readCalls||0)+1;note('read-call',row);}try{return Reflect.apply(nativeRead,this,args);}catch(e){if(row)note('read-throw',row,{error:errorInfo(e)});throw e;}};
  if(nativeCancel)rp.cancel=function(...args){const row=readers.get(this);if(row){row.cancelled=true;note('reader-cancel',row,{reason:errorInfo(args[0]),stack:String(new Error().stack)});}return Reflect.apply(nativeCancel,this,args);};
  if(nativeRelease)rp.releaseLock=function(...args){const row=readers.get(this),stack=row?String(new Error().stack):'';const result=Reflect.apply(nativeRelease,this,args);if(row)note('reader-release',row,{stack,encodedBodyCompleted:stack.includes('encoded-response.mjs')&&!!row.readCalls&&!row.cancelled});return result;};
}

// QA-only observation. No request failure is reclassified or suppressed.
export function installContextMediaTrace(){
  const env=globalThis;if(env.__contextMediaTraceSnapshot)return;
  const records=[],ids=new WeakMap();let serial=0,dropped=0;
  const identify=o=>o&&(typeof o==='object'||typeof o==='function')?(ids.get(o)||(ids.set(o,++serial),serial)):null;
  const read=(o,k)=>{try{return o?.[k]??null;}catch{return null;}};
  const describe=error=>{try{return {errorName:String(error?.name??''),errorMessage:String(error?.message??error).slice(0,250)};}catch{return {errorName:'unavailable',errorMessage:'unavailable'};}};
  const isMedia=o=>{try{return typeof env.HTMLMediaElement==='function'&&o instanceof env.HTMLMediaElement;}catch{return false;}};
  const owners=element=>{
    try{
      const music=(env.RG??env.__G)?.music;if(!music)return [];
      const list=[...(Array.isArray(music.players)?music.players:[]),music.current,music._preloadedFile?.player],seen=new Set(),out=[];
      for(const p of list)if(p&&p.element===element&&!seen.has(p)){
        seen.add(p);out.push({owner:identify(p),engine:identify(music),track:read(p,'id'),disposed:read(p,'disposed'),failed:read(p,'failed'),
          stopAt:read(p,'stopAt'),pausedAfterFade:read(p,'_pausedAfterFade'),current:music.current===p,
          preloaded:music._preloadedFile?.player===p,desiredTrack:read(music,'_desiredTrack')});
      }return out;
    }catch{return [];}
  };
  const tracked=new WeakSet(),hooks={};
  const install=(proto,name,descriptor)=>{try{Object.defineProperty(proto,name,descriptor);return true;}catch{return false;}};
  const note=(event,element,extra={})=>{
    try{
      if(records.length>=512){dropped++;return;}
      records.push({event,wall:Date.now(),mono:env.performance?.now?.()??null,element:identify(element),src:read(element,'src'),
        currentSrc:read(element,'currentSrc'),paused:read(element,'paused'),ended:read(element,'ended'),readyState:read(element,'readyState'),
        networkState:read(element,'networkState'),mediaError:read(element,'error')?{code:read(element.error,'code'),message:read(element.error,'message')}:null,
        owners:owners(element),...extra});
    }catch{dropped++;}
  };
  const watch=element=>{
    if(!isMedia(element)||tracked.has(element))return;
    tracked.add(element);
    for(const event of ['error','abort','emptied','loadstart','canplay','stalled'])element.addEventListener(event,()=>note('media-'+event,element));
  };
  const source=element=>read(element,'currentSrc')||read(element,'src');
  const wrap=(proto,name,accept=isMedia)=>{
    const descriptor=proto&&Object.getOwnPropertyDescriptor(proto,name),native=descriptor?.value;
    if(!descriptor?.configurable||typeof native!=='function')return false;
    return install(proto,name,{...descriptor,value:function(...args){
      const observe=accept(this,args);let oldSource=null;
      if(observe){try{watch(this);oldSource=source(this);note(name+'-before',this,{sourceURL:oldSource,stack:String(new Error().stack).slice(0,1800)});}catch{}}
      let result;
      try{result=Reflect.apply(native,this,args);}catch(error){if(observe)note(name+'-throw',this,{sourceURL:oldSource,...describe(error)});throw error;}
      if(observe)note(name+'-after',this,{sourceURL:oldSource});
      return result;
    }});
  };
  const proto=env.HTMLMediaElement?.prototype;
  hooks.pause=wrap(proto,'pause');hooks.load=wrap(proto,'load');
  hooks.removeAttribute=wrap(env.Element?.prototype,'removeAttribute',(element,args)=>isMedia(element)&&args[0]==='src');
  const src=proto&&Object.getOwnPropertyDescriptor(proto,'src');
  hooks.src=false;
  if(src?.configurable&&typeof src.set==='function')hooks.src=install(proto,'src',{...src,set:function(value){
    try{watch(this);note('src-set-before',this,{sourceURL:source(this)});}catch{}
    let result;try{result=Reflect.apply(src.set,this,[value]);}catch(error){note('src-set-throw',this,describe(error));throw error;}
    note('src-set-after',this,{sourceURL:source(this)});return result;
  }});
  env.__contextMediaTraceSnapshot=()=>({records:records.slice(),dropped,hooks:{...hooks}});
}

// IDs are Playwright Request identities. URL/time matches are candidates only;
// duplicate/range requests stay ambiguous and never authorize failure filtering.
export function correlateContextMediaRequests(snapshot,ledger,ledgerDropped=0){
  const available=Array.isArray(snapshot?.records),hooksComplete=['pause','load','removeAttribute','src'].every(k=>snapshot?.hooks?.[k]===true),
    evidenceComplete=available&&hooksComplete&&!snapshot.dropped&&!ledgerDropped&&!snapshot.diagnosticError;
  return {available,hooks:snapshot?.hooks??null,hooksComplete,evidenceComplete,dropped:snapshot?.dropped??0,ledgerDropped,diagnosticError:snapshot?.diagnosticError??null,records:(snapshot?.records||[]).map(event=>{
    const urls=new Set([event.sourceURL,event.src,event.currentSrc].filter(Boolean));
    const ids=ledger.filter(r=>urls.has(r.url)&&r.startedAt<=event.wall&&(r.endedAt==null||r.endedAt>=event.wall)).map(r=>r.id);
    return {...event,inflightRequestIDs:ids,requestCorrelation:!evidenceComplete?'incomplete-evidence':ids.length===1?'unique-url-time-candidate':ids.length?'ambiguous':'none'};
  })};
}

// Keep every raw failure. Only a fully observed, already-faded menu owner's
// exact media request can be labelled expected; uncertainty stays unexpected.
export function classifyContextRequestFailures({requests,ledger,diagnostics,mediaTrace,expectedMenuURL}={}){
  const result={unexpected:[],expectedRetirements:[],rejections:[]};
  if(!Array.isArray(requests))return {...result,unexpected:[{diagnosticError:'missing raw request failures'}]};
  const reject=(failure,reason)=>{result.unexpected.push(failure);result.rejections.push({url:failure?.url??null,error:failure?.error??null,reason});};
  const finite=Number.isFinite,safe=Number.isSafeInteger;
  const complete=requests.length<32&&Array.isArray(diagnostics)&&diagnostics.length<64&&Array.isArray(ledger)&&ledger.length<512&&
    Array.isArray(mediaTrace?.records)&&mediaTrace.records.length<512&&mediaTrace?.available===true&&mediaTrace.hooksComplete===true&&mediaTrace.evidenceComplete===true&&
    !mediaTrace.diagnosticError&&mediaTrace.dropped===0&&mediaTrace.ledgerDropped===0&&['pause','load','removeAttribute','src'].every(k=>mediaTrace.hooks?.[k]===true);
  const recordedFailures=Array.isArray(ledger)?ledger.filter(r=>r?.terminal==='failed'):[];
  const orphan=recordedFailures.find(r=>requests.filter(f=>f?.url===r.url&&f?.error===r.error).length!==1);
  const orphanDiagnostic=Array.isArray(diagnostics)&&diagnostics.find(d=>d?.event==='failed'&&requests.filter(f=>f?.url===d.url&&f?.error===d.failure).length!==1);
  if(orphan||orphanDiagnostic){result.unexpected.push({diagnosticError:'unmatched recorded request failure'});}
  if(Array.isArray(mediaTrace?.records)&&mediaTrace.records.some(e=>e?.event==='media-error'||e?.mediaError!=null))result.unexpected.push({diagnosticError:'native media error observed'});
  let approvedURL=false;try{const url=new URL(expectedMenuURL);approvedURL=url.href===expectedMenuURL&&url.pathname.endsWith('/assets/audio/menu_the_ika_swing_aoi_kenban.mp3')&&!url.search&&!url.hash;}catch{}
  for(const failure of requests){
    if(!complete||!Array.isArray(mediaTrace.records)||!Array.isArray(ledger)||!Array.isArray(diagnostics)){reject(failure,'incomplete observation');continue;}
    if(!approvedURL||failure?.url!==expectedMenuURL||failure?.error!=='net::ERR_ABORTED'){reject(failure,'not the observed menu cancellation');continue;}
    const failed=ledger.filter(r=>r?.url===failure.url&&r.terminal==='failed');
    if(requests.filter(r=>r?.url===failure.url).length!==1||failed.length!==1){reject(failure,'ambiguous raw failure or request');continue;}
    const request=failed[0],id=request.id;
    if(!safe(id)||id<1||ledger.filter(r=>r?.id===id).length!==1||request.resourceType!=='media'||request.phase!=='startup'||request.error!==failure.error||
      !finite(request.startedAt)||!finite(request.endedAt)||request.endedAt<request.startedAt){reject(failure,'invalid media request identity');continue;}
    const diagnostic=diagnostics.filter(d=>d?.event==='failed'&&d.id===id);
    if(diagnostic.length!==1||diagnostic[0].url!==failure.url||diagnostic[0].resourceType!=='media'||diagnostic[0].phase!=='startup'||diagnostic[0].failure!==failure.error){reject(failure,'missing exact failed-request diagnostic');continue;}
    const records=mediaTrace.records;
    const sourceElements=new Set(records.filter(e=>e&&[e.sourceURL,e.src,e.currentSrc].includes(failure.url)).map(e=>e.element));
    if(sourceElements.size!==1||![...sourceElements].every(e=>safe(e)&&e>0)){reject(failure,'ambiguous source element');continue;}
    const element=[...sourceElements][0],events=records.filter(e=>e?.element===element);
    const owners=events.flatMap(e=>Array.isArray(e.owners)?e.owners:[]),ownerIDs=new Set(owners.map(o=>o?.owner)),engines=new Set(owners.map(o=>o?.engine));
    if(ownerIDs.size!==1||engines.size!==1||!owners.length||owners.some(o=>!safe(o?.owner)||o.owner<1||!safe(o.engine)||o.engine<1||o.track!=='menu'||o.failed!==false)){
      reject(failure,'ambiguous or failed owner');continue;
    }
    const owner=[...ownerIDs][0],engine=[...engines][0];
    if(events.some(e=>e.event==='media-error'||e.mediaError!=null)){reject(failure,'media error observed');continue;}
    let lastWall=-Infinity,lastMono=-Infinity;
    if(events.some(e=>{const invalid=!finite(e.wall)||!finite(e.mono)||e.wall<lastWall||e.mono<lastMono;lastWall=e.wall;lastMono=e.mono;return invalid;})){reject(failure,'nonmonotonic media trace');continue;}
    const exact=e=>e?.requestCorrelation==='unique-url-time-candidate'&&Array.isArray(e.inflightRequestIDs)&&e.inflightRequestIDs.length===1&&e.inflightRequestIDs[0]===id;
    const hasOwner=(e,disposed,pausedAfterFade)=>Array.isArray(e?.owners)&&e.owners.length===1&&e.owners[0].owner===owner&&e.owners[0].engine===engine&&
      e.owners[0].track==='menu'&&e.owners[0].failed===false&&e.owners[0].disposed===disposed&&e.owners[0].pausedAfterFade===pausedAfterFade&&
      e.owners[0].current===false&&e.owners[0].preloaded===false&&e.owners[0].desiredTrack===null&&finite(e.owners[0].stopAt)&&e.owners[0].stopAt>0;
    const retirementStack=e=>typeof e?.stack==='string'&&e.stack.includes('/src/audio/streamedTrack.js')&&e.stack.includes('/patches/local-quality/music-idle.mjs')&&e.stack.includes('retireStream')&&e.stack.includes('.dispose');
    const sequence=['media-canplay','pause-before','pause-after','pause-before','pause-after','removeAttribute-before','removeAttribute-after','load-before','load-after','media-abort','media-emptied'];
    // Only repeated healthy readiness before the first fade pause is harmless.
    // Reloads, source writes, extra aborts and all post-pause events remain exact.
    // A busy host may also report a stalled load before the first canplay. That
    // canplay proves the same request recovered; later stalls stay unexpected.
    const recoveredStall=e=>e?.event==='media-stalled'&&exact(e)&&e.paused===false&&e.src===failure.url&&e.currentSrc===failure.url&&
      e.owners?.length===1&&e.owners[0].current===true&&e.owners[0].disposed===false&&e.owners[0].desiredTrack==='menu';
    while(recoveredStall(events[3]))events.splice(3,1);
    let readyEnd=3;while(events[readyEnd]?.event==='media-canplay')readyEnd++;
    const ready=events.slice(3,readyEnd),tail=events.slice(readyEnd),startup=['src-set-before','src-set-after','media-loadstart'];
    if(!ready.length||tail.length!==sequence.length-1||events.some(e=>!Array.isArray(e.owners))||
      startup.some((name,i)=>events[i]?.event!==name)||tail.some((event,i)=>event.event!==sequence[i+1])){reject(failure,'extra or missing menu lifecycle event');continue;}
    if(events[0].src!==''||events[1].src!==failure.url||events[2].src!==failure.url||events[2].currentSrc!==failure.url){reject(failure,'initial media source not proved');continue;}
    const matched=[ready[0],...tail];
    const [canplay,fadePause,fadePaused,disposePause,disposedPaused,remove,removed,load,loaded,abort,emptied]=matched;
    // Chromium can deliver the requestfailed callback between the native abort
    // and emptied events. Require the same unique request through abort,
    // and no in-flight candidate at emptied if it already ended.
    const emptiedFollowsFailure=request.endedAt>=abort.wall&&request.endedAt<emptied.wall&&
      emptied.requestCorrelation==='none'&&Array.isArray(emptied.inflightRequestIDs)&&emptied.inflightRequestIDs.length===0;
    if(!ready.every(e=>exact(e)&&e.paused===false&&e.src===failure.url&&e.currentSrc===failure.url&&e.owners.length===1&&
      e.owners[0].owner===owner&&e.owners[0].engine===engine&&e.owners[0].disposed===false&&e.owners[0].failed===false&&e.owners[0].preloaded===false&&
      ((e.owners[0].current===true&&e.owners[0].desiredTrack==='menu')||
       (e.owners[0].current===false&&e.owners[0].desiredTrack===null&&e.owners[0].stopAt===fadePause.owners?.[0]?.stopAt)))||
      !matched.slice(0,-1).every(exact)||!(exact(emptied)||emptiedFollowsFailure)||canplay.paused!==false||canplay.owners?.length!==1||canplay.owners[0].owner!==owner||canplay.owners[0].disposed!==false||canplay.owners[0].current!==true||canplay.owners[0].desiredTrack!=='menu'||
      !hasOwner(fadePause,false,false)||fadePause.paused!==false||typeof fadePause.stack!=='string'||!fadePause.stack.includes('/src/audio/streamedTrack.js')||fadePause.stack.includes('.dispose')||fadePause.stack.includes('retireStream')||
      !hasOwner(fadePaused,false,false)||fadePaused.paused!==true||fadePaused.owners[0].stopAt!==fadePause.owners[0].stopAt||
      ![disposePause,disposedPaused,remove,removed,load,loaded].every(e=>hasOwner(e,true,true)&&e.paused===true&&e.owners[0].stopAt===fadePause.owners?.[0]?.stopAt)||
      ![disposePause,remove,load].every(retirementStack)){
      reject(failure,'not a normal completed menu fade');continue;
    }
    if(remove.sourceURL!==failure.url||removed.sourceURL!==failure.url||load.sourceURL!==failure.url||loaded.sourceURL!==failure.url||
      remove.src!==failure.url||removed.src!==''||load.src!==''||loaded.src!==''||abort.src!==''||emptied.src!==''||
      !matched.every(e=>e.currentSrc===failure.url)||events.some(e=>e.wall>=remove.wall&&e.event==='src-set-after')||
      events.filter(e=>e.event==='load-before').length!==1||events.filter(e=>e.event==='removeAttribute-before').length!==1||
      request.startedAt>canplay.wall||request.endedAt<abort.wall||events.some(e=>e.wall>request.endedAt&&e.event==='media-canplay')){
      reject(failure,'source changed or request/unload order unproved');continue;
    }
    result.expectedRetirements.push({id,url:failure.url,element,owner,engine,retiredAt:remove.wall,failedAt:request.endedAt,
      reason:'fully observed normal faded menu retirement'});
  }
  return result;
}

// Bounded metadata only. The strict classifier above stays the sole gate.
// Show ownership/ordering without emitting URLs, tracks, stack strings or errors.
export function summarizeContextMenuRetirement({classification,ledger,trace,expectedMenuURL}={}) {
  const id = n => Number.isSafeInteger(n) && n > 0 ? n : null;
  const yes = n => typeof n === 'boolean' ? n : null;
  const tally = n => Number.isSafeInteger(n) && n >= 0 ? Math.min(n,512) : null;
  const lifecycle = new Set(['src-set-before','src-set-after','media-loadstart','media-canplay','pause-before','pause-after','removeAttribute-before','removeAttribute-after','load-before','load-after','media-abort','media-emptied','media-error','media-stalled']);
  const correlations = new Set(['unique-url-time-candidate','incomplete-evidence','ambiguous','none']);
  const reasons = new Set(['incomplete observation','not the observed menu cancellation','ambiguous raw failure or request','invalid media request identity','missing exact failed-request diagnostic','ambiguous source element','ambiguous or failed owner','media error observed','nonmonotonic media trace','extra or missing menu lifecycle event','initial media source not proved','not a normal completed menu fade','source changed or request/unload order unproved']);
  const rows = Array.isArray(ledger) && typeof expectedMenuURL === 'string' ? ledger.filter(r=>r?.url===expectedMenuURL) : [];
  const failures = rows.filter(r=>r.terminal==='failed');
  const failureTime = failures.length===1 && Number.isFinite(failures[0].endedAt) ? failures[0].endedAt : null;
  const relative = wall => failureTime===null || !Number.isFinite(wall) ? null : Math.min(180000,Math.max(-180000,Math.round(wall-failureTime)));
  const records = Array.isArray(trace?.records) ? trace.records : [];
  const menuElements = new Set(records.filter(e=>typeof expectedMenuURL==='string'&&[e?.sourceURL,e?.src,e?.currentSrc].includes(expectedMenuURL)).map(e=>id(e.element)).filter(Boolean));
  const stackMatch = s => typeof s==='string'&&s.includes('/src/audio/streamedTrack.js')&&s.includes('/patches/local-quality/music-idle.mjs')&&s.includes('retireStream')&&s.includes('.dispose');
  const desired = n => n === null || n === 'menu' || n === 'opening' || n === 'battle' ? n : 'other';
  return {
    observed:trace?.available===true, hooksComplete:trace?.hooksComplete===true, evidenceComplete:trace?.evidenceComplete===true,
    dropped:tally(trace?.dropped),ledgerDropped:tally(trace?.ledgerDropped),menuElements:menuElements.size,menuRequests:rows.length,
    failedMenuRequests:failures.length,acceptedMenuRetirements:tally(classification?.expectedRetirements?.length),
    rejections:(Array.isArray(classification?.rejections)?classification.rejections:[]).filter(r=>typeof expectedMenuURL==='string'&&r?.url===expectedMenuURL).slice(0,4).map(r=>reasons.has(r.reason)?r.reason:'other'),
    requests:rows.slice(0,4).map(r=>({id:id(r.id),startMs:relative(r.startedAt),endMs:relative(r.endedAt),
      failed:r.terminal==='failed',aborted:r.error==='net::ERR_ABORTED',media:r.resourceType==='media',startup:r.phase==='startup'})),
    events:records.filter(r=>menuElements.has(id(r?.element))&&lifecycle.has(r.event)).slice(-18).map(r=>({
      phase:r.event,element:id(r.element),relativeMs:relative(r.wall),paused:yes(r.paused),nativeRetirement:stackMatch(r.stack),
      requestCorrelation:correlations.has(r.requestCorrelation)?r.requestCorrelation:null,
      inFlight:(Array.isArray(r.inflightRequestIDs)?r.inflightRequestIDs:[]).slice(0,3).map(id).filter(Boolean),
      owners:(Array.isArray(r.owners)?r.owners:[]).slice(0,2).map(o=>({id:id(o?.owner),engine:id(o?.engine),
        current:yes(o?.current),disposed:yes(o?.disposed),failed:yes(o?.failed),preloaded:yes(o?.preloaded),faded:yes(o?.pausedAfterFade),desired:desired(o?.desiredTrack)})),
    })),
  };
}

// Every phase emitted by the shared menu helper has an explicit native control
// admission. Unknown phases fail closed rather than skipping the input guard.
export function contextMenuControlForPhase(label) {
  const phases = {
    'native main menu readiness': { selector: '.iw-main [data-id="play"]', menu: 'main' },
    'native mode menu': { selector: '.iw-modesel [data-id="mode-turf"]', menu: 'mode' },
    'native turf pointer readiness': { selector: '.iw-modesel [data-id="mode-turf"]', menu: 'mode' },
    'native setup menu': { selector: '.iw-setup [data-id="map-tidewater"]', menu: 'setup' },
    'native stage pointer readiness': { selector: '.iw-setup [data-id="map-tidewater"]', menu: 'setup' },
    'native start pointer readiness': { selector: '.iw-setup [data-id="start"].iw-btn--start', menu: 'setup' },
  };
  assert(Object.hasOwn(phases,label), 'Unknown native menu phase: ' + label);
  return phases[label];
}

// A separate terminal browser lane. Do not run more gameplay checks on this
// page after intentional context loss; it closes with the reload dialog up.
export async function nativeContextRecoveryProof() {
  const { G } = await import(new URL('src/core/ctx.js', document.baseURI).href);
  const g = G.game, match = G.match, paint = G.paint;
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const receipt = globalThis.__contextRecoveryReceipt = { stages: [], simulatedInput: 'native padMenuPressed Start edge and public menu API', realGPUEvents: true };
  const mark = stage => { receipt.stages.push({ stage, at: performance.now() }); };
  const snapshot = () => {
    let gridHash = 2166136261;
    for (const value of paint.grid) gridHash = Math.imul(gridHash ^ value, 16777619) >>> 0;
    return { time: match.time, gameTime: G.time, ticks: g.s3Clock?.ticks ?? 0, frame: g._frameN ?? 0,
      paused: match.paused, paintVersion: paint.version, counts: [...paint.counts], gridLength: paint.grid.length, gridHash,
      actors: G.actors.map(a => ({ nid: a.nid ?? null, pos: [a.pos.x, a.pos.y, a.pos.z], hp: a.hp, alive: a.alive, respawnTimer: a.respawnTimer })) };
  };
  const pressStart = () => {
    const previous = g.input.pad, hadEdge = g.input.padMenuPressed.has(9);
    // Headless Chromium has no physical controller. Inject only its native
    // connected-pad/Start edge; leave pollPad and the routing logic untouched.
    g.input.pad ||= { buttons: [], axes: [] }; g.input.padMenuPressed.add(9);
    try { g._padMenus(); } finally { g.input.pad = previous; if (!hadEdge) g.input.padMenuPressed.delete(9); }
  };
  const frame = count => { for (let i = 0; i < count; i++) g._frame(1 / 60); };
  check(match?.state === 'playing' && !G.netm, 'Recovery lane requires a real offline playing match');
  g.debug.freeze(); g.debug.freezeBots(); g._skipRender = true;
  // A paintable top-level face can have a fully buried midpoint; choose a
  // genuinely live CPU turf cell instead of assuming the geometric centre is
  // playable. Preserve a real game-owned paint splat and the real GPU atlas.
  let sample = null;
  for (const f of G.level.faces) {
    if (!f.paintable || !f.turf || !f.atlas || f.grid < 0 || f.su <= 3 || f.sv <= 3) continue;
    const cx = (f.nu - 1) / 2, cy = (f.nv - 1) / 2;
    let best = Infinity;
    for (let j = 0; j < f.nv; j++) for (let i = 0; i < f.nu; i++) {
      const k = f.grid + j * f.nu + i;
      if (paint.dead[k] || paint.grid[k]) continue;
      const distance = Math.abs(i - cx) + Math.abs(j - cy);
      if (distance < best) { sample = { face: f, i, j }; best = distance; }
      if (!best) break;
    }
    if (sample) break;
  }
  check(sample, 'No live, unpainted CPU turf cell for GPU context recovery seed');
  const { face, i, j } = sample;
  const center = face.origin.clone()
    .addScaledVector(face.u, (i + 0.5) * face.cu)
    .addScaledVector(face.v, (j + 0.5) * face.cv)
    .addScaledVector(face.n, .005);
  const firstArea = paint.splat(center, 1, 1, { face: face.id, kind: 'shot', seed: .37, instant: true });
  const secondArea = paint.splat(center, 1, 0, { face: face.id, kind: 'shot', seed: .37, instant: true });
  const seededArea = firstArea + secondArea;
  paint.flush(1 / 60); G.renderer.getContext().finish();
  check(seededArea > 0 && paint.grid.some(value => value !== 0), 'Real CPU/GPU paint seed did not claim turf');
  receipt.seed = { face: face.id, area: seededArea, version: paint.version }; mark('paint-seeded');

  g.pause(); check(match.paused && g.menus.current === 'pause', 'Ordinary pause did not open');
  const ordinaryPause = snapshot(); frame(60);
  const ordinaryPaused = snapshot();
  check(ordinaryPaused.time === ordinaryPause.time && ordinaryPaused.gameTime === ordinaryPause.gameTime, 'Ordinary pause advanced simulation');
  pressStart();
  check(!match.paused, 'Ordinary native Start edge did not resume'); frame(60);
  const ordinaryResumed = snapshot();
  check(Math.abs(ordinaryResumed.time - ordinaryPaused.time + 1) < 1e-8 && Math.abs(ordinaryResumed.gameTime - ordinaryPaused.gameTime - 1) < 1e-8, 'Ordinary resume did not advance exactly sixty fixed ticks');
  g.pause(); g.resume(); check(!match.paused, 'Ordinary direct resume did not work');
  receipt.ordinary = { before: ordinaryPause, paused: ordinaryPaused, resumed: ordinaryResumed }; mark('ordinary-pause-resume');

  // Observe all native startup audio network activity before deliberately
  // destroying the WebGL context. Keep normal failure reporting fail-closed.
  const audioIdle = globalThis.__awaitContextRecoveryAudioIdle;
  check(typeof audioIdle === 'function', 'Missing audio network settlement guard');
  await audioIdle();
  // Reproduce the confirmed open-pause-menu edge. Context loss is caused by
  // the real extension, not by synthesizing DOM lost/restored events.
  g.pause(); check(match.paused && g.menus.current === 'pause', 'Loss must begin with the pause menu open');
  const gl = G.renderer.getContext(), canvas = G.renderer.domElement, extension = gl.getExtension('WEBGL_lose_context');
  check(extension, 'WEBGL_lose_context is unavailable; native acceptance is not a skip');
  const event = name => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { canvas.removeEventListener(name, receive); reject(Error('Timed out waiting for actual ' + name)); }, 30000);
    function receive(e) { clearTimeout(timer); resolve({ type: e.type, trusted: e.isTrusted, at: performance.now() }); }
    canvas.addEventListener(name, receive, { once: true });
  });
  g.debug.unfreeze();
  const lost = event('webglcontextlost'); extension.loseContext(); receipt.lostEvent = await lost;
  check(gl.isContextLost() && g.R._contextLost, 'Actual WebGL loss did not latch renderer recovery');
  const grid = paint.grid, savedGrid = grid.slice(), counts = paint.counts, overlay = g.R._contextRecoveryOverlay;
  const matchIdentity = G.match, paintIdentity = G.paint;
  check(overlay && document.querySelectorAll('.iw-webgl-recovery').length === 1, 'Expected one native reload dialog');
  receipt.lost = snapshot(); mark('context-lost');
  // A promise resolved by a DOM listener may resume before dispatch finishes.
  // WEBGL_lose_context forbids restoration until the lost event has completed;
  // yield one task, not another microtask, before requesting the real restore.
  await new Promise(resolve => setTimeout(resolve, 0));
  const restored = event('webglcontextrestored'); extension.restoreContext(); receipt.restoredEvent = await restored;
  check(!gl.isContextLost() && g.R._contextLost, 'Restore must recover GL while retaining terminal game latch');
  receipt.restored = snapshot(); mark('context-restored');

  g.debug.unfreeze(); pressStart(); g.resume();
  const startResult = await g.api.startMatch({ mapId: 'tidewater', mode: 'turf' });
  const attractResult = g._startAttract();
  check(startResult === false && attractResult === false, 'A terminal restart entry was accepted');
  frame(60);
  // Exercise the final installed platform driver, not only debug/direct-frame.
  // Persist progress before awaiting: a rejected observation must still leave
  // evidence, without treating incomplete callbacks as terminal acceptance.
  const observation = receipt.rafObservation = { callbacks: 0, timestamps: [], startedAt: performance.now(), elapsed: 0, status: 'pending' };
  const observationState = () => {
    let platform = null, platformError = null;
    try { platform = g.platform?.snapshot?.() ?? null; } catch (error) { platformError = String(error); }
    return { at: performance.now(), hidden: document.hidden, visibilityState: document.visibilityState,
      hasFocus: document.hasFocus(), platform, platformError };
  };
  observation.before = observationState();
  const captureAfterAttempts = () => {
    receipt.afterResumeAttempts = snapshot();
    receipt.identities = { match: G.match === matchIdentity, paint: G.paint === paintIdentity, grid: paint.grid === grid,
      counts: paint.counts === counts, overlay: g.R._contextRecoveryOverlay === overlay,
      everyGridByte: grid.length === savedGrid.length && grid.every((value, i) => value === savedGrid[i]) };
    receipt.dialog = { count: document.querySelectorAll('.iw-webgl-recovery').length, role: overlay.getAttribute('role'),
      connected: overlay.isConnected, buttons: [...overlay.querySelectorAll('button')].map(button => button.textContent), text: overlay.textContent };
    receipt.terminal = { contextLost: g.R._contextLost, glRestored: !gl.isContextLost(), frozen: g.frozen,
      startResult, attractResult, observedRAF: receipt.rafObservation.callbacks, directFrames: 60 };
  };
  try {
    await new Promise((resolve, reject) => {
      let pendingRAF = null;
      const timer = setTimeout(() => {
        if (pendingRAF !== null) cancelAnimationFrame(pendingRAF);
        pendingRAF = null;
        observation.status = 'timed-out';
        reject(Error('Native RAF observation did not complete'));
      // The same 120 real callbacks take ~22 s at the 5.5 fps observed on
      // heavily loaded CI SwiftShader. Keep every frame/state assertion while
      // allowing scheduling latency; a missing RAF still fails boundedly.
      }, 45000);
      const next = timestamp => {
        pendingRAF = null;
        observation.timestamps.push(timestamp);
        observation.callbacks++;
        observation.elapsed = performance.now() - observation.startedAt;
        if (observation.callbacks === 120) {
          clearTimeout(timer); observation.status = 'complete'; resolve();
        } else pendingRAF = requestAnimationFrame(next);
      };
      pendingRAF = requestAnimationFrame(next);
    });
  } finally {
    observation.elapsed = performance.now() - observation.startedAt;
    observation.after = observationState();
    // Diagnostic collection must not replace the original timeout rejection.
    try { captureAfterAttempts(); } catch (error) {
      receipt.postAttemptDiagnosticError = String(error);
      if (observation.status === 'complete') throw error;
    }
  }
  check(Object.values(receipt.identities).every(Boolean), 'Terminal recovery replaced CPU ownership or reload UI');
  for (const key of ['time', 'gameTime', 'ticks', 'frame', 'paintVersion', 'gridLength', 'gridHash'])
    check(receipt.afterResumeAttempts[key] === receipt.lost[key], 'Terminal state advanced: ' + key);
  check(JSON.stringify(receipt.afterResumeAttempts.actors) === JSON.stringify(receipt.lost.actors), 'Terminal actors changed');
  check(JSON.stringify(receipt.afterResumeAttempts.counts) === JSON.stringify(receipt.lost.counts), 'Terminal turf totals changed');
  check(match.paused && receipt.dialog.count === 1 && receipt.dialog.connected, 'Terminal pause/dialog did not persist');
  mark('terminal-restart-rejected');
  return receipt;
}

export function validateContextRecoveryReceipt(receipt) {
  assert.deepEqual(receipt.stages.map(x => x.stage), ['paint-seeded', 'ordinary-pause-resume', 'context-lost', 'context-restored', 'terminal-restart-rejected']);
  assert.equal(receipt.realGPUEvents, true);
  assert.equal(receipt.lostEvent.type, 'webglcontextlost'); assert.equal(receipt.restoredEvent.type, 'webglcontextrestored');
  assert.equal(receipt.lostEvent.trusted, true); assert.equal(receipt.restoredEvent.trusted, true);
  assert(receipt.seed.area > 0); assert(receipt.lost.counts.some(x => x > 0));
  assert.deepEqual(Object.keys(receipt.identities).sort(), ['counts', 'everyGridByte', 'grid', 'match', 'overlay', 'paint']);
  assert(Object.values(receipt.identities).every(x => x === true));
  for (const key of ['time', 'gameTime', 'ticks', 'frame', 'paintVersion', 'gridLength', 'gridHash']) assert.equal(receipt.afterResumeAttempts[key], receipt.lost[key], key);
  assert.deepEqual(receipt.afterResumeAttempts.actors, receipt.lost.actors);
  assert.deepEqual(receipt.afterResumeAttempts.counts, receipt.lost.counts);
  assert.equal(receipt.afterResumeAttempts.paused, true); assert.equal(receipt.dialog.count, 1); assert.equal(receipt.dialog.role, 'alertdialog');
  assert.equal(receipt.dialog.connected, true); assert.deepEqual(receipt.dialog.buttons, ['切れる直前の記録をコピー', 'ゲームを再読み込み']);
  assert.equal(receipt.terminal.contextLost, true); assert.equal(receipt.terminal.glRestored, true);
  assert.equal(receipt.terminal.frozen, false); assert.equal(receipt.terminal.startResult, false); assert.equal(receipt.terminal.attractResult, false);
  assert.equal(receipt.terminal.observedRAF, 120); assert.equal(receipt.terminal.directFrames, 60);
  assert.equal(receipt.ordinary.paused.paused, true); assert.equal(receipt.ordinary.resumed.paused, false);
  assert.equal(receipt.ordinary.paused.gameTime, receipt.ordinary.before.gameTime); assert.equal(receipt.ordinary.paused.time, receipt.ordinary.before.time);
  assert(Math.abs(receipt.ordinary.resumed.gameTime - receipt.ordinary.paused.gameTime - 1) < 1e-8);
  assert(Math.abs(receipt.ordinary.resumed.time - receipt.ordinary.paused.time + 1) < 1e-8);
}

export function validateContextStartupReceipt(receipt) {
  assert.equal(receipt.route, 'native-menu-start');
  assert.equal(receipt.gestures.length, 1);
  assert.deepEqual(receipt.gestures[0], { type: 'click', trusted: true, selector: '.iw-setup [data-id="start"].iw-btn--start' });
  assert.equal(receipt.events.filter(x => x.event === 'native-start-clicked').length, 1);
  assert.equal(receipt.events.find(x => x.event === 'native-start-clicked').attempt, 1);
  assert.equal(receipt.admission.mode, 'match'); assert.equal(receipt.admission.state, 'playing');
  assert.equal(receipt.admission.attract, false); assert.equal(receipt.admission.local, true);
  assert.equal(receipt.admission.sameMatch, true); assert.equal(receipt.admission.audioState, 'running');
  assert.equal(receipt.admission.recordedShooterFire, true);
}

// Only pre-loss playback evidence can admit the known retired-menu request.
// Keep a detached, immutable copy so a later request cannot inherit that proof.
export function captureContextRecoveryAudioAdmission({ requests, siteURL, revision, receipt }) {
  const snapshot = receipt?.snapshots?.at(-1);
  assert.equal(receipt?.enabled, true, 'Streamed music observation is unavailable');
  assert.equal(snapshot?.reason, 'native-playing-capture-ready', 'Missing pre-loss music snapshot');
  assert(!snapshot.error && snapshot.state?.ownerGlobal === 'RG' && snapshot.state.ownerPresent && snapshot.state.musicPresent,
    'Missing pre-loss music owner evidence');
  const raw = Object.freeze(requests.map(row => Object.freeze({ ...row })));
  const admission = classifyRetiredMenuAudioAbort({ requests: raw, siteURL, revision, receipt,
    gameplayState: snapshot.state.matchState });
  return Object.freeze({ requests: raw,
    verified: Object.freeze(admission.verified.map(row => Object.freeze(row))),
    unverified: Object.freeze(admission.unverified.map(row => Object.freeze(row))) });
}

export function validateContextRecoveryAudioAdmission(admission, { requests, httpFailures, errors, events }) {
  assert(admission && Array.isArray(admission.requests), 'Missing pre-loss audio admission');
  assert.deepEqual(admission.unverified, [], 'Audio startup produced unverified failed network requests');
  assert.deepEqual(requests, admission.requests, 'New or changed failed request after pre-loss audio admission');
  assert.deepEqual(httpFailures, [], 'Audio startup returned HTTP errors');
  assert.deepEqual(errors, []);
  assert.deepEqual(events, []);
}

export function recoveryInputPath(key) {
  const namespaces = { 'upstream/': 'inkwave-public/', 'patch/': 'patches/splatoon3/', 'touch-layout/': 'patches/touch-layout/',
    'reliability/': 'patches/reliability/', 'local-quality/': 'patches/local-quality/', 'network-replication/': 'patches/network-replication/',
    'loading-cache/': 'patches/loading-cache/', 'practice-range/': 'patches/practice-range/', 'native-stages/': 'patches/native-stages/', 'build-script/': 'scripts/' };
  const prefix = Object.keys(namespaces).find(p => key.startsWith(p));
  assert(prefix && !key.split('/').includes('..'), 'Unknown/unsafe build input namespace: ' + key);
  return namespaces[prefix] + key.slice(prefix.length);
}

export async function main(siteArg = '_site', outArg = 'reports/context-recovery-browser') {
  const site = path.resolve(siteArg), out = path.resolve(outArg); fs.mkdirSync(out, { recursive: true });
  const build = JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json'))), hash = b => crypto.createHash('sha256').update(b).digest('hex');
  assert.equal(hash(JSON.stringify(build.artifacts)), build.contentHash, 'Build content identity mismatch');
  assert.equal(hash(JSON.stringify(build.files)), build.inputHash, 'Build source identity mismatch');
  for (const [file, digest] of Object.entries(build.artifacts)) assert.equal(hash(fs.readFileSync(path.join(site, file))), digest, file);
  const root = fileURLToPath(new URL('../', import.meta.url));
  const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const tree = new Map(execFileSync('git', ['ls-tree', '-r', '-z', sourceSha], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).split('\0').filter(Boolean).map(row => { const [meta, file] = row.split('\t'); return [file, meta.split(' ')[2]]; }));
  const sourceInputs = Object.entries(build.files).map(([key, digest]) => { const file = recoveryInputPath(key); assert.equal(hash(fs.readFileSync(path.join(root, file))), digest, key); return file; });
  assert.equal(hash(fs.readFileSync(path.join(root, 'scripts/build-inkwave.mjs'))), build.build.script, 'Build pipeline mismatch');
  const harnessInputs = ['scripts/check-inkwave-context-recovery-browser.mjs',
    'scripts/lib/inkwave-projectile-menu-start.mjs', 'scripts/lib/inkwave-range-menu-entry.mjs',
    'scripts/lib/inkwave-streamed-music-diagnostics.mjs', 'scripts/lib/inkwave-browser-media-admission.mjs',
    'scripts/lib/inkwave-start-progress.mjs'];
  sourceInputs.push('scripts/build-inkwave.mjs', ...harnessInputs);
  const blobs = execFileSync('git', ['hash-object', '--', ...sourceInputs], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  sourceInputs.forEach((file, i) => assert.equal(blobs[i], tree.get(file), 'Build input differs from checkout: ' + file));
  const required = ['src/main.js', 'src/core/renderer.js', 'patches/splatoon3/runtime/clock.mjs', 'patches/splatoon3/runtime/recovery-gate.mjs'];
  for (const file of ['inkwave-public/src/main.js', 'inkwave-public/src/core/renderer.js', 'patches/splatoon3/runtime/clock.mjs', 'patches/splatoon3/runtime/recovery-gate.mjs']) assert(sourceInputs.includes(file), 'Required source input omitted from identity: ' + file);
  const moduleHashes = Object.fromEntries(required.map(file => { const digest = build.artifacts[file]; assert(digest, 'Missing required emitted module: ' + file); return [file, digest]; }));
  const errors = [], consoleMessages = [], requests = [], httpFailures = [], events = [], served = new Set(), audioNetwork = [];
  const startupProgress = [];
  let startFailures = 0, startupPageUnresponsive = false;
  // Preserve every raw failure; only proved pre-loss menu retirement is admitted.
  const requestDiagnostics = [], failedRequestURLs = new Set();
  const requestIDs = new WeakMap(), audioRequestLedger = []; let requestSerial = 0, audioRequestLedgerDropped = 0;
  const requestID = r => requestIDs.get(r) || (requestIDs.set(r,++requestSerial),requestSerial);
  const settleAudioRequest = (r,event) => { const row=audioRequestLedger.find(x=>x.id===requestID(r)); if(row){row.endedAt=Date.now();row.terminal=event;row.error=r.failure()?.errorText??null;} };
  let requestPhase = 'startup';
  const recordRequestDiagnostic = (event, request) => {
    if (requestDiagnostics.length >= 64) return;
    let timing = null, timingError = null;
    try { timing = request.timing(); } catch (error) { timingError = String(error); }
    requestDiagnostics.push({ event, phase: requestPhase, at: new Date().toISOString(),
      id: requestID(request), url: request.url(), resourceType: request.resourceType(), timing, timingError,
      failure: request.failure()?.errorText ?? null });
  };
  let preLossAudio = null, preLossAudioAdmission = null, preLossMedia = null, requestClassification = null, expectedMenuURL = null;
  const streamedMusicReceipt = { sourceSha, revision: build.build.revision, contentHash: build.contentHash };
  const classifyObservedRequests = snapshot => classifyContextRequestFailures({requests,ledger:audioRequestLedger,diagnostics:requestDiagnostics,
    mediaTrace:correlateContextMediaRequests(snapshot,audioRequestLedger,audioRequestLedgerDropped),expectedMenuURL});
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.mp3': 'audio/mpeg' };
  const server = http.createServer((req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname), file = path.resolve(site, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!file.startsWith(site + path.sep) || !fs.statSync(file).isFile()) throw Error('Missing file');
      // Chromium can report a streamed no-store response aborted after EOF: https://github.com/microsoft/playwright/issues/42742
      const cacheControl = path.extname(file) === '.html' ? 'no-store' : 'no-cache, max-age=0, must-revalidate';
      served.add(path.relative(site, file)); res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream', 'cache-control': cacheControl });
      fs.createReadStream(file).on('error', error => { errors.push('HTTP stream: ' + error.message); res.destroy(error); }).pipe(res);
    } catch { res.writeHead(404); res.end('Not found'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const siteURL = 'http://127.0.0.1:' + server.address().port + '/';
  let browser, context, page, startup = null, primary = null, result = null, lastStage = 'verified-build';
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: true, channel: 'chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.tracing.start({ screenshots: false, snapshots: true, sources: false });
    page = await context.newPage();
    const streamedMusic = await observeStreamedMusic({ context, page, ownerGlobal: 'RG',
      assetURL: new URL('_versions/' + build.build.revision + '/assets/audio/Jet_Arrow.mp3', siteURL).href,
      receipt: streamedMusicReceipt });
    const pendingAudio = new Set();
    const audioRequest = r => /\.(?:mp3|ogg|wav)(?:[?#]|$)/i.test(r.url());
    page.on('request', r => { if (audioRequest(r)) pendingAudio.add(r); });
    page.on('request', r => { requestID(r); if (audioRequest(r)) { if(audioRequestLedger.length<512)audioRequestLedger.push({id:requestID(r),url:r.url(),resourceType:r.resourceType(),phase:requestPhase,startedAt:Date.now(),endedAt:null}); else audioRequestLedgerDropped++; } });
    page.on('request', r => { if (audioRequest(r) && audioNetwork.length < 512) audioNetwork.push({event:'start',url:r.url(),at:Date.now()}); });
    page.on('requestfinished', r => pendingAudio.delete(r));
    page.on('requestfinished', r => settleAudioRequest(r,'finished'));
    page.on('requestfinished', r => { if (audioRequest(r) && audioNetwork.length < 512) audioNetwork.push({event:'finished',url:r.url(),at:Date.now(),timing:r.timing()}); });
    await page.exposeFunction('__awaitContextRecoveryAudioIdle', async () => {
      // Observe stable quiet and live battle playback without altering either.
      const deadline = Date.now() + 30000;
      let quietSince = null;
      for (;;) {
        const now = Date.now();
        if (pendingAudio.size === 0) {
          quietSince ??= now;
          if (now - quietSince >= 750) break;
        } else quietSince = null;
        assert(now < deadline, 'Native startup audio fetch did not settle');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      try { preLossAudio = await page.evaluate(() => globalThis.__contextAudioOwnerSnapshot?.() ?? null); }
      catch (error) { preLossAudio = { diagnosticError:String(error?.message || error) }; }
      await streamedMusic.snapshot('native-playing-capture-ready');
      preLossAudioAdmission = captureContextRecoveryAudioAdmission({ requests, siteURL,
        revision: build.build.revision, receipt: streamedMusicReceipt });
      validateContextRecoveryAudioAdmission(preLossAudioAdmission, { requests, httpFailures, errors, events });
      try { preLossMedia=await page.evaluate(()=>globalThis.__contextMediaTraceSnapshot?.()??null); } catch(error){preLossMedia={diagnosticError:String(error?.message||error)};}
      requestClassification=classifyObservedRequests(preLossMedia);
      if (requestClassification.unexpected.length) try {
        const trace=correlateContextMediaRequests(preLossMedia,audioRequestLedger,audioRequestLedgerDropped);
        console.error('Context recovery menu retirement provenance:',JSON.stringify(summarizeContextMenuRetirement({
          classification:requestClassification,ledger:audioRequestLedger,trace,expectedMenuURL,
        })));
      } catch { /* preserve original strict gate */ }
      assert.deepEqual(requestClassification.unexpected, [], 'Audio startup produced unexplained failed network requests');
      assert.deepEqual(httpFailures, [], 'Audio startup returned HTTP errors');
    });
    page.on('pageerror', e => errors.push(e.message)); page.on('crash', () => events.push('crash')); page.on('close', () => events.push('close'));
    page.on('response', r => { if (r.status() >= 400 && httpFailures.length < 32) httpFailures.push({ url: r.url(), status: r.status() }); });
    page.on('response', r => { if (audioRequest(r.request()) && audioNetwork.length < 512) audioNetwork.push({event:'headers',url:r.url(),at:Date.now(),status:r.status()}); });
    page.on('requestfailed', r => { pendingAudio.delete(r); if (requests.length < 32) requests.push({ url: r.url(), error: r.failure()?.errorText }); });
    page.on('requestfailed', r => settleAudioRequest(r,'failed'));
    page.on('requestfailed', r => { if (audioRequest(r) && audioNetwork.length < 512) audioNetwork.push({event:'failed',url:r.url(),error:r.failure()?.errorText,at:Date.now(),timing:r.timing()}); });
    page.on('requestfailed', r => {
      if (failedRequestURLs.size < 32) failedRequestURLs.add(r.url());
      recordRequestDiagnostic('failed', r);
    });
    page.on('requestfinished', r => {
      if (failedRequestURLs.has(r.url())) recordRequestDiagnostic('same-url-finished-after-failure', r);
    });
    page.on('console', m => {
      const type = m.type(), message = m.text();
      if (appendStartupProgress(startupProgress, type, message)) return;
      if (type === 'error' && message.startsWith('[inkwave] match start failed')) startFailures++;
      if (consoleMessages.length < 32) consoleMessages.push({ type, text: message.slice(0, 1500) });
    });
    // Diagnostic only. Observe the actual owner that calls AbortController,
    // without delaying, replacing or suppressing any native audio/network call.
    await page.addInitScript(() => {
      const original = AbortController.prototype.abort;
      globalThis.__inkwaveAudioAbortTrace = [];
      AbortController.prototype.abort = function(...args) {
        const stack = new Error('AbortController source').stack || '';
        if (stack.includes('load-deadline.mjs') || stack.includes('authorized-samples.mjs')) {
          const trace = globalThis.__inkwaveAudioAbortTrace;
          if (trace.length < 80) trace.push({ at: performance.now(), reason: String(args[0]?.message || args[0] || ''), stack: stack.slice(0, 2400) });
        }
        return Reflect.apply(original, this, args);
      };
    });
    await page.addInitScript(installAudioRequestTrace);
    await page.addInitScript(installContextMediaTrace);
    await page.addInitScript(installContextStartupProgress);
    await page.addInitScript(() => localStorage.setItem('inkwave.settings', JSON.stringify({ quality: 'low', shadows: false, bloom: false, minimap: true })));
    await page.goto('http://127.0.0.1:' + server.address().port + '/?skipTitle', { waitUntil: 'domcontentloaded', timeout: 30000 }); lastStage = 'navigated';
    await page.evaluate(async () => {
      globalThis.RG = (await import(new URL('src/core/ctx.js', document.baseURI))).G;
      globalThis.__contextStartupGestures = [];
      const selector = '.iw-setup [data-id="start"].iw-btn--start';
      document.addEventListener('click', event => {
        if (event.target?.closest?.(selector) && __contextStartupGestures.length < 8) {
          __contextStartupGestures.push({ type: event.type, trusted: event.isTrusted, selector });
          try { globalThis.__contextStartupProgress?.observe(true); } catch { /* diagnostic only */ }
        }
      }, true);
    });
    // One bounded startup budget. The actual menu handler owns audio unlock,
    // preparation and match admission; no direct startMatch or readiness stub.
    // It bounds a hung start and is not a speed requirement: passing CI runs on the
    // software renderer reached 'playing' 113-183 s after launch, so 180 s left no margin.
    const startupBegan = Date.now(), startupDeadline = startupBegan + 300000;
    const remainingMs = () => { const left = startupDeadline - Date.now(); assert(left > 0, 'Native startup deadline exceeded'); return left; };
    await page.waitForFunction(() => (globalThis.RG?.game?.menus && RG.s3?.installed && RG.mode !== 'boot') || !!document.querySelector('#boot-error')?.textContent, null, { timeout: remainingMs() });
    const bootError = await page.evaluate(() => document.querySelector('#boot-error')?.textContent || ''); assert(!bootError, bootError);
    const identity = await page.evaluate(() => ({ baseURI: document.baseURI, revision: new URL(document.baseURI).pathname.split('/').filter(Boolean).at(-1) }));
    assert.equal(identity.revision, build.build.revision); expectedMenuURL=new URL('assets/audio/menu_the_ika_swing_aoi_kenban.mp3',identity.baseURI).href; lastStage = 'booted';
    const { startProjectileThroughMenu } = await import('./lib/inkwave-projectile-menu-start.mjs');
    const { rangeMenuControlReady } = await import('./lib/inkwave-range-menu-entry.mjs');
    startup = { route: 'native-menu-start', events: [] };
    await startProjectileThroughMenu(page, {
      remainingMs, receipt: startup.events,
      waitForPhase: async (predicate, label) => {
        await page.waitForFunction(predicate, null, { timeout: remainingMs() });
        const control = contextMenuControlForPhase(label);
        await page.waitForFunction(rangeMenuControlReady, control, { timeout: remainingMs() });
        lastStage = label;
      },
    });
    lastStage = 'trusted-start-clicked';
    await page.waitForFunction(() => {
      try { globalThis.__contextStartupProgress?.observe(); } catch { /* diagnostic only */ }
      return RG.mode === 'match' && RG.game.match === RG.match && RG.match?.state === 'playing' && !RG.match.attract && RG.match.local?.isLocal && RG.match.controller && RG.game.hud?._visible && !document.querySelector('.iw-lineup');
    }, null, { timeout: remainingMs() });
    startup.gestures = await page.evaluate(() => __contextStartupGestures);
    startup.admission = await page.evaluate(() => ({ mode: RG.mode, state: RG.match.state, attract: !!RG.match.attract,
      local: !!RG.match.local?.isLocal, sameMatch: RG.game.match === RG.match, audioState: RG.audio?.ctx?.state,
      recordedShooterFire: RG.audio?._weaponBank?.authorized?.byEvent?.has('shooter:fire') === true,
      audioOwner:(()=>{try{return globalThis.__contextAudioOwnerSnapshot?.() ?? null;}catch(error){return {diagnosticError:String(error?.message || error)};}})() }));
    startup.elapsedMs = Date.now() - startupBegan;
    validateContextStartupReceipt(startup); lastStage = 'playing';
    requestPhase = 'context-proof';
    const proof = await page.evaluate(nativeContextRecoveryProof); validateContextRecoveryReceipt(proof);
    requestPhase = 'post-context-proof';
    assert.equal(await page.locator('.iw-webgl-recovery').isVisible(), true);
    // Do not reclassify post-loss failures against stale pre-loss playback.
    validateContextRecoveryAudioAdmission(preLossAudioAdmission, { requests, httpFailures, errors, events });
    const finalMedia=await page.evaluate(()=>globalThis.__contextMediaTraceSnapshot?.()??null);
    requestClassification=classifyObservedRequests(finalMedia);
    assert.deepEqual(errors, []); assert.deepEqual(requestClassification.unexpected, []); assert.deepEqual(httpFailures, []); assert.deepEqual(events, []);
    for (const file of required) assert(served.has(file) || served.has('_versions/' + build.build.revision + '/' + file), 'Required emitted module was not served: ' + file);
    result = { ok: true, browser: browser.version(), identity, startup, proof }; lastStage = 'accepted';
  } catch (error) {
    primary = error;
    let startupDiagnostic;
    if (lastStage === 'trusted-start-clicked') {
      const reply = page && !page.isClosed() && !events.includes('crash')
        ? await readStartupProgressWithin(() => page.evaluate(() => globalThis.__contextStartupProgress?.read() ?? null))
        : { unavailable: true };
      startupPageUnresponsive = !!reply.timedOut;
      const last = reply.last || startupProgress.at(-1) || null;
      startupDiagnostic = { lastStage, routeTail: startup?.events?.at(-1)?.event ?? null, last,
        missing: contextStartupMissing(last?.phase), pageSnapshotTimedOut: !!reply.timedOut,
        startFailures, pageErrors: errors.length, httpFailures: httpFailures.length, transitions: startupProgress.slice(-12) };
      console.error('Context recovery startup progress:', JSON.stringify(startupDiagnostic));
    }
    let partial = null, diagnosticError = null;
    if (!startupPageUnresponsive && page && !page.isClosed() && !events.includes('crash')) try { partial = await boundedStartupArtifactRead(() => page.evaluate(() => ({ proof: globalThis.__contextRecoveryReceipt || null, startupGestures: globalThis.__contextStartupGestures || [] }))); } catch (e) { diagnosticError = e.message; }
    result = { ok: false, error: error.stack || String(error), partial, diagnosticError, startupDiagnostic };
    if (!startupPageUnresponsive && page && !page.isClosed() && !events.includes('crash')) try {
      result.audioCancellation = await boundedStartupArtifactRead(() => page.evaluate(() => ({
        aborts: (globalThis.__inkwaveAudioAbortTrace || []).slice(-80),
        authorized: globalThis.RG?.audio?._weaponBank?.authorized?.stats?.() ?? null,
        realS3: globalThis.RG?.audio?._realS3Loader?.stats?.() ?? null,
      })));
      console.error('Context recovery audio cancellation provenance:', JSON.stringify(result.audioCancellation));
    } catch (diagnosticFailure) {
      result.audioCancellationError = String(diagnosticFailure?.message || diagnosticFailure);
    }
  } finally {
    let audioTrace = null, audioOwnerFinal = null, mediaTrace = null;
    if (!startupPageUnresponsive && page && !page.isClosed() && !events.includes('crash')) try { ({audioTrace,audioOwnerFinal,mediaTrace} = await boundedStartupArtifactRead(() => page.evaluate(() => ({audioTrace:globalThis.__audioRequestTrace ?? null,audioOwnerFinal:globalThis.__contextAudioOwnerSnapshot?.() ?? null,mediaTrace:globalThis.__contextMediaTraceSnapshot?.()??null})))); } catch {}
    result = { ...result, audioNetwork, audioTrace, audioOwnerFinal, preLossAudio, preLossAudioAdmission, streamedMusicReceipt, preLossMedia, mediaTrace:correlateContextMediaRequests(mediaTrace,audioRequestLedger,audioRequestLedgerDropped), audioRequestLedger, audioRequestLedgerDropped, requestClassification, startup, lastStage, harnessBlobs: Object.fromEntries(harnessInputs.map(file => [file, tree.get(file)])), build: { sourceSha, verifiedSourceInputs: sourceInputs.length, revision: build.build.revision, inputHash: build.inputHash, contentHash: build.contentHash }, moduleHashes, errors, requests, requestDiagnostics, httpFailures, consoleMessages, events: [...events], served: [...served].sort() };
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
    if (context) try { await context.tracing.stop({ path: path.join(out, 'trace.zip') }); } catch (error) { if (!primary) primary = error; }
    if (browser) try { await browser.close(); } catch (error) { if (!primary) primary = error; }
    await new Promise(resolve => server.close(resolve));
    if (primary && result.ok) { result.ok = false; result.cleanupError = primary.stack || String(primary); }
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
  }
  if (primary) throw primary;
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv[2], process.argv[3]).catch(error => { console.error(error); process.exitCode = 1; });
