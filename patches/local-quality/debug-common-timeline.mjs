// Opt-in only. All observations are device-local. Clock units: monotonic ms.
// No observer, scheduler, global API patch, or report aggregation on the ordinary path.
const finite = Number.isFinite;
const txt = (s, n=96) => typeof s === 'string' && s.length ? s.slice(0,n) : null;
const key = x => Number.isSafeInteger(x) ? x : txt(x);
const intersect = (a,b,c,d) => Math.max(0, Math.min(b,d)-Math.max(a,c));
const bound = (v,lo,hi,fallback) => Number.isSafeInteger(v) && v>=lo && v<=hi ? v : fallback;
const states = new Set(['measured','estimated','unavailable','not-sampled']);
const partitions = new Set(['frame','outside','wait']);
const getBounds = (a,b) => finite(a) && finite(b) && b>=a;
const domains = new Set(['main','worker','gpu','browser']);
export const getDebugTimeline = (env=globalThis) => env?.__inkwaveDebugTimeline ?? null;

class Ring {
  constructor(limit) { this.buf=new Array(limit); this.total=0; }
  push(x) { this.buf[this.total++ % this.buf.length]=x; }
  values() { const n=Math.min(this.total,this.buf.length), out=new Array(n); for(let i=0;i<n;i++) out[i]=this.buf[(this.total-n+i)%this.buf.length]; return out; }
  clear(){ this.buf.fill(undefined); this.total=0; }
  get lost() { return Math.max(0,this.total-this.buf.length); }
}

export function durationStats(values) {
  const r=values.filter(finite).sort((a,b)=>a-b), n=r.length, sum=r.reduce((a,b)=>a+b,0);
  const q=p=>n?r[Math.max(0,Math.ceil(n*p)-1)]:null;
  return {samples:n,meanMs:n?sum/n:null,p50Ms:q(.5),p95Ms:q(.95),p99Ms:q(.99),maxMs:q(1),totalMs:n?sum:null};
}
function unionLength(ranges,a=-Infinity,b=Infinity) {
  const r=ranges.map(([s,e])=>[Math.max(a,s),Math.min(b,e)]).filter(([s,e])=>e>s).sort((x,y)=>x[0]-y[0]);
  let end=-Infinity, sum=0; for(const [s,e] of r){if(e>end){sum+=e-Math.max(s,end); end=e;}} return sum;
}
// Sweep with a fixed priority. Inclusive spans, nested spans, overlapping external callback
// observers, and parallel tracks cannot inflate the interval. "main" means synchronous
// wall occupancy, NOT retired instructions; browser/OS preemption may occur inside it.
export function partitionFrame(start,end,events) {
  if(!getBounds(start,end)) return null;
  const edges=[],counts=[0,0,0]; const keys=['frame','outside','wait'];
  for(const e of events) {
    const p=keys.indexOf(e.partition);
    if(e.domain!=='main'||e.track!=='main'||e.clock!=='main'||e.basis!=='measured'||p<0||
      (p===2 && (!e.evidence || e.blocking!==true))||!getBounds(e.start,e.end)) continue;
    const s=Math.max(start,e.start), t=Math.min(end,e.end); if(t>=s && e.end>=start && e.start<=end){if(t>s || (e.start===e.end&&e.start>=start&&e.start<end))counts[p]++;if(t>s)edges.push([s,p,1],[t,p,-1]);}
  }
  edges.sort((a,b)=>a[0]-b[0]);
  const active=[0,0,0], totals=[0,0,0,0]; let prev=start;
  const accumulate=t=>{const k=active.findIndex(v=>v>0);totals[k<0?3:k]+=t-prev;prev=t;};
  for(const [t,k,delta] of edges){accumulate(t);active[k]+=delta;}
  accumulate(end);
  return {intervalMs:end-start,mainCallbackWallMs:counts[0]?totals[0]:null,outsideCallbackWallMs:counts[1]?totals[1]:null,confirmedWaitMs:counts[2]?totals[2]:null,proofCounts:{frame:counts[0],outside:counts[1],wait:counts[2]},unattributedMs:totals[3],balanceErrorMs:end-start-totals.reduce((a,b)=>a+b,0)};
}
function aggregate(events) {
  const children=new Map(), groups=new Map();
  for(const e of events)if(e.parentId!==null){const a=children.get(e.parentId)??[];a.push(e);children.set(e.parentId,a);}
  for(const e of events){
    const name=[e.domain,e.track,e.kind,e.basis]; const k=JSON.stringify(name);
    const g=groups.get(k)??{name,n:0,inclusive:[],exclusive:[]};groups.set(k,g);g.n++;
    if(e.ms===null)continue;g.inclusive.push(e.ms);
    if((e.domain==='main'&&e.track==='main'||e.domain==='worker') && e.execution!==false && e.partition!=='wait' && e.basis==='measured' && getBounds(e.start,e.end)){
      const nested=(children.get(e.id)??[]).filter(c=>c.domain===e.domain&&c.track===e.track&&e.clock!==null&&c.clock===e.clock&&c.basis==='measured'&&c.execution!==false&&c.partition!=='wait'&&(c.execution===true||c.domain==='main'&&['frame','outside'].includes(c.partition))&&getBounds(c.start,c.end));
      g.exclusive.push(e.ms-unionLength(nested.map(c=>[c.start,c.end]),e.start,e.end));
    }
  }
  return [...groups.values()].map(g=>({domain:g.name[0],track:g.name[1],kind:g.name[2],basis:g.name[3],count:g.n,inclusive:durationStats(g.inclusive),exclusiveOfObservedChildren:durationStats(g.exclusive)}));
}
function mainRange(e) {
  return getBounds(e.mainStart,e.mainEnd) && finite(e.placementErrorMs) ? [e.mainStart,e.mainEnd,e.placementErrorMs] : null;
}
// Only explicit, definitely ordered finish->start edges can contribute. A parent/child
// relationship is not a sequential dependency. Unknown/missing predecessors are reported;
// there is no proof that this partial DAG is the true critical path to physical presentation.
function dependencyPath(events) {
  const byId=new Map(events.map(e=>[e.id,e])), graph=new Map(), incoming=new Map(), scores=new Map(), pred=new Map();
  const audit={missing:0,unplaced:0,ambiguousOrder:0,reversed:0,accepted:0,cyclic:0};let best=null;
  for(const v of events) {
    if(v.basis==='measured'&&v.ms!==null) {graph.set(v.id,[]);incoming.set(v.id,0);scores.set(v.id,v.ms);}
  }
  for(const v of events)for(const id of v.after||[]){
    const u=byId.get(id);if(!u){audit.missing++;continue;}
    if(!graph.has(v.id)||!graph.has(u.id)){audit.unplaced++;continue;}
    let delta,err;
    if(u.clock!==null&&u.clock===v.clock&&getBounds(u.start,u.end)&&getBounds(v.start,v.end)){
      delta=v.start-u.end;err=(u.uncertaintyMs||0)+(v.uncertaintyMs||0);
    } else {
      const a=mainRange(u),b=mainRange(v);if(!a||!b){audit.unplaced++;continue;}
      delta=b[0]-a[1]; err=a[2]+b[2];
    }
    if(delta+err<0){audit.reversed++;continue;}
    if(delta-err<0){audit.ambiguousOrder++;continue;}
    graph.get(id).push(v.id);incoming.set(v.id,incoming.get(v.id)+1);audit.accepted++;
  }
  const queue=[...incoming].filter(([,n])=>n===0).map(([id])=>id);
  for(let i=0;i<queue.length;i++) {
    const id=queue[i]; if(pred.has(id)&&(best===null||scores.get(id)>scores.get(best)))best=id;
    for(const next of graph.get(id)){
      const sum=scores.get(id)+byId.get(next).ms;
      if(!pred.has(next)||sum>scores.get(next)){scores.set(next,sum);pred.set(next,id);}
      const n=incoming.get(next)-1; incoming.set(next,n);if(n===0)queue.push(next);
    }
  }
  audit.cyclic=graph.size-queue.length;
  const path=[];if(!audit.cyclic)for(let id=best;id!=null;id=pred.get(id))path.push(id);
  path.reverse();
  return {status:path.length?'observed-causal-chain-lower-bound':'unavailable',durationMs:path.length?scores.get(best):null,eventIds:path,audit,
    complete:false,reason:'Observed serial span durations only. Unseen tasks, queue gaps and physical presentation are not inferred.'};
}
function parallel(events) {
  const byTrack=new Map(), unplaced={worker:0,gpu:0};let trackLimitDrops=0;
  for(const e of events) {
    if(e.basis!=='measured'||!(e.domain==='main'||e.domain==='worker'||e.domain==='gpu'))continue;
    if(e.domain==='main'&&(e.track!=='main'||!['frame','outside'].includes(e.partition)))continue;
    if(e.domain!=='main'){
      // Queue transit/fence brackets are not CPU/GPU execution. Execution producers mark
      // occupancy explicitly; time-only GPU results are retained in their own summaries.
      if(e.execution!==true){if(!mainRange(e))unplaced[e.domain]++;continue;}
    }
    if(e.partition==='wait'||e.execution===false)continue;
    const r=mainRange(e);if(!r){if(e.domain!=='main')unplaced[e.domain]++;continue;}
    const k=e.domain+':'+e.track;
    if(!byTrack.has(k)&&byTrack.size>=32){trackLimitDrops++;continue;}
    if(!byTrack.has(k))byTrack.set(k,[]);byTrack.get(k).push(r);
  }
  const merged=rs=>{
    const a=rs.filter(([s,e])=>e>s).sort((x,y)=>x[0]-y[0]),o=[];
    for(const [s,t] of a){const p=o.at(-1);if(p&&p[1]>=s)p[1]=Math.max(p[1],t);else o.push([s,t]);}
    return o;
  };
  const overlap=(a,b)=>{let i=0,j=0,n=0;while(i<a.length&&j<b.length){n+=intersect(...a[i],...b[j]);if(a[i][1]<=b[j][1])i++;else j++;}return n;};
  const tracks=[...byTrack].map(([k,r])=>[k,merged(r.map(([s,e,u])=>[s+u,e-u])),merged(r.map(([s,e,u])=>[s-u,e+u]))]);
  const pairs=[];for(let i=0;i<tracks.length;i++)for(let j=i+1;j<tracks.length;j++){
    const a=tracks[i],b=tracks[j];pairs.push({tracks:[a[0],b[0]],minMs:overlap(a[1],b[1]),maxMs:overlap(a[2],b[2])});
  }
  return {observedPairs:pairs,trackLimitDrops,unplacedSamples:unplaced,meaning:'Bounds for retained, calibrated execution evidence only; no overlap inferred from unplaced GPU elapsed queries.'};
}

export function createDebugTimeline({now=()=>performance.now(),mode='light',eventLimit=2048,frameLimit=120,anomalyMs=50,sampleEvery=8,anomalyLimit=3,anomalyEventLimit=384}={}) {
  const events=new Ring(bound(eventLimit,8,8192,2048)), frames=new Ring(bound(frameLimit,4,512,120));
  const maxEpisodes=bound(anomalyLimit,1,8,3), maxEpisodeEvents=bound(anomalyEventLimit,8,2048,384);
  const clocks=new Map(), caps=new Map(), retainedIds=new Set();const episodes=[];
  let comparisonReader=null;
  let seq=0,frameId=0,active=null,prev=null,rejected=0,limiterDrops=0,episodesLost=0,epoch=0,ignoredCaps=0,ignoredClocks=0;
  const forensic=mode==='forensic', every=forensic?1:bound(sampleEvery,1,256,8);
  const threshold=finite(anomalyMs)&&anomalyMs>0?anomalyMs:50;
  function retain(ep,e) {
    if(ep.ids.has(e.id))return;
    if(ep.events.length>=maxEpisodeEvents){ep.dropped++;return;}
    ep.events.push(e);ep.ids.add(e.id);
  }
  function belongs(ep,e){return e.frameId!=null && e.frameId>=ep.firstId && e.frameId<=ep.lastId || getBounds(e.mainStart,e.mainEnd) && e.mainEnd>=ep.start && e.mainStart< (ep.end??Infinity);}
  function anomaly(id,start,end){
    if(episodes.some(e=>id>=e.firstId&&id<=e.lastId))return;
    if(episodes.length===maxEpisodes){episodes.shift();episodesLost++;}
    const recent=frames.values(),first=recent.find(f=>f.id>=id-2);
    const ep={id,firstId:Math.max(1,id-2),lastId:id+2,start:first?.start??start,end:null,triggerStart:start,gapMs:end-start,events:[],ids:new Set(),dropped:0,historyAlreadyOverwritten:events.lost>0,reason:'callback-start gap exceeds threshold; cause not established'};
    episodes.push(ep);for(const e of events.values())if(belongs(ep,e))retain(ep,e);
  }
  const sink={
    now, mode:forensic?'forensic':'light',
    get captureEpoch(){return epoch;},
    get sampled(){return active!==null && (forensic||active.id%every===1%every||episodes.some(e=>active.id<=e.lastId&&active.id>=e.firstId));},
    get frameId(){return active?.id??null;},get frameSpanId(){return active?.span??null;},
    nextId(prefix='s'){return (txt(prefix,32)||'s')+':'+epoch+':'+(++seq);},
    setComparisonReader(fn){comparisonReader=typeof fn==='function'?fn:null;},
    clock(id,s={}) {
      id=txt(id);if(!id||id==='main'||!finite(s.offsetMs)||!finite(s.errorMs)||s.errorMs<0){ignoredClocks++;return false;}
      if(!clocks.has(id)&&clocks.size>=64){ignoredClocks++;return false;}
      clocks.set(id,{offsetMs:s.offsetMs,errorMs:s.errorMs,method:txt(s.method),samples:Number.isSafeInteger(s.samples)?s.samples:null});return true;
    },
    capability(id,s={}) {
      id=txt(id);if(!id||!states.has(s.status)||(!caps.has(id)&&caps.size>=256)){ignoredCaps++;return false;}
      caps.set(id,{status:s.status,reason:txt(s.reason,192),lastUpdatedEpoch:epoch,...(s.scope==='attachment'?{scope:'attachment'}:{})});return true;
    },
    record(v) {
      if(!v||!domains.has(v.domain)||!txt(v.track)||!txt(v.kind)||!states.has(v.basis)){rejected++;return false;}
      const id=key(v.id)??sink.nextId();if(retainedIds.has(id)){rejected++;return false;}const placed=getBounds(v.start,v.end), duration=finite(v.durationMs)&&v.durationMs>=0?v.durationMs:null;
      if((v.uncertaintyMs!=null&&(!finite(v.uncertaintyMs)||v.uncertaintyMs<0))||(v.start!=null||v.end!=null)&&!placed || v.basis==='measured'&&!placed&&duration===null){rejected++;return false;}
      const clock=txt(v.clock),uncertaintyMs=finite(v.uncertaintyMs)&&v.uncertaintyMs>=0?v.uncertaintyMs:null;
      const c=clock==='main'?{offsetMs:0,errorMs:0}:clocks.get(clock);
      const e={id,domain:v.domain,track:txt(v.track),kind:txt(v.kind),basis:v.basis,clock,
        start:placed?v.start:null,end:placed?v.end:null,ms:['measured','estimated'].includes(v.basis)?(placed?v.end-v.start:duration):null,
        mainStart:placed&&c?v.start+c.offsetMs:null,mainEnd:placed&&c?v.end+c.offsetMs:null,uncertaintyMs,
        placementErrorMs:placed&&c?c.errorMs+(uncertaintyMs||0):null,frameId:key(v.frameId),stepId:key(v.stepId),taskId:key(v.taskId),
        parentId:key(v.parentId),after:Array.isArray(v.after)?[...new Set(v.after.slice(0,12).map(key).filter(x=>x!==null))]:[],partition:partitions.has(v.partition)?v.partition:null,blocking:v.blocking===true,execution:typeof v.execution==='boolean'?v.execution:null,evidence:txt(v.evidence,160)};
      const old=events.buf[events.total%events.buf.length];if(old)retainedIds.delete(old.id);retainedIds.add(id);
      events.push(e);for(const ep of episodes)if(belongs(ep,e))retain(ep,e);return id;
    },
    beginFrame(stamp,requestId=null,source='platform') {
      const start=now();if(!finite(start))return null;
      const id=++frameId;
      if(prev&&start>=prev.start){
        frames.push({id:prev.id,span:prev.span,start:prev.start,callbackEnd:prev.end,end:start,source:prev.source,disposition:prev.disposition,rafTimestamp:prev.stamp,requestId:prev.requestId});
        for(const ep of episodes)if(ep.end===null&&prev.id>=ep.lastId)ep.end=start;
        if(start-prev.start>=threshold)anomaly(prev.id,prev.start,start);
      }
      active={id,span:sink.nextId('raf'),disposition:'no-game-frame-report',source:source==='offline-ab-fixture'?source:'platform',start,end:null,stamp:finite(stamp)?stamp:null,requestId};prev=active;return active;
    },
    endFrame(token) {
      if(!token||active!==token)return;const end=now();active.end=finite(end)?end:null;
      sink.record({id:active.span,domain:'main',track:'main',kind:active.source==='platform'?'raf.callback':'fixture.raf.callback',clock:'main',basis:'measured',start:active.start,end:active.end,frameId:active.id,
        partition:'frame',execution:true,after:active.requestId?[active.requestId]:[],evidence:'Synchronous callback envelope; includes preemption, not CPU instruction time.'});
      active=null;
    },
    discontinuity(){if(active)sink.endFrame(active);prev=null;},
    markSkip(){limiterDrops++;if(active)active.disposition='explicit-cap-skip';},
    markGameFrameReported(){if(active)active.disposition='game-frame-reported';},
    reset(){epoch++;clocks.clear();ignoredCaps=ignoredClocks=0;retainedIds.clear();events.clear();frames.clear();episodes.length=0;frameId=0;seq=0;active=prev=null;rejected=limiterDrops=episodesLost=0;},
    report() {
      const ev=events.values(),fr=frames.values();
      const ids=new Set(ev.map(e=>e.id));
      const budgetEvents=ev.slice();for(const f of fr)if(f.span&&!ids.has(f.span)&&getBounds(f.start,f.callbackEnd))budgetEvents.push({domain:'main',track:'main',clock:'main',basis:'measured',partition:'frame',start:f.start,end:f.callbackEnd});
      const budgets=fr.map(f=>({...f,...partitionFrame(f.start,f.end,budgetEvents)}));
      const lanes=Object.fromEntries([...domains].map(d=>{const v=ev.filter(e=>e.domain===d);return [d,{records:v.length,measuredDurations:v.filter(e=>e.basis==='measured'&&e.ms!==null).length,estimatedDurations:v.filter(e=>e.basis==='estimated'&&e.ms!==null).length,mainPlaced:v.filter(e=>mainRange(e)).length,unavailable:v.filter(e=>e.basis==='unavailable').length,notSampled:v.filter(e=>e.basis==='not-sampled').length}];}));
      const anomalyCandidates=ep=>{
        const t0=fr.find(f=>f.id===ep.id)?.start??ep.triggerStart,t1=t0+ep.gapMs;
        const q=ep.events.filter(e=>e.kind!=='raf.callback'&&e.kind!=='fixture.raf.callback'&&e.basis==='measured'&&e.ms>0&&mainRange(e)&&e.mainStart>=t0&&e.mainEnd<=t1&&(e.execution===true||(e.domain==='main'&&e.track==='main'&&['frame','outside'].includes(e.partition))));
        const best=new Map();for(const e of q){const k=e.domain+':'+e.track;if(!best.has(k)||best.get(k).ms<e.ms)best.set(k,{id:e.id,kind:e.kind,ms:e.ms,track:e.track,domain:e.domain});}
        return {status:q.length?'observed-contributors-not-proven-causes':'unavailable',largestOccupiedSpanPerTrack:[...best.values()].sort((a,b)=>b.ms-a.ms).slice(0,8)};
      };
      const anomalies=episodes.map(ep=>({frameId:ep.id,range:[ep.firstId,ep.lastId],start:ep.start,end:ep.end,postWindowComplete:ep.end!==null,historyAlreadyOverwritten:ep.historyAlreadyOverwritten,recordsDropped:ep.dropped,reason:ep.reason,gapMs:ep.gapMs,
        events:ep.events,candidates:anomalyCandidates(ep),causal:dependencyPath(ep.events)}));
      let comparison; if(comparisonReader){try{comparison=comparisonReader();}catch{comparison={status:'unavailable',reason:'Comparison snapshot failed'};}}
      return {schema:'inkwave-timeline-v1',comparison,captureEpoch:epoch,mode:sink.mode,sampleEvery:every,units:'milliseconds',
        clockConvention:'local monotonic + offset = main monotonic. Placement errors do not include unknown UA clock rounding. No mapping is fabricated for elapsed-only GPU samples.',
        clocks:Object.fromEntries(clocks),coverage:{lanes,capabilities:Object.fromEntries(Array.from(caps,([k,v])=>[k,v.lastUpdatedEpoch!==epoch && v.scope!=='attachment' && (v.status==='measured'||v.status==='estimated')
          ? {...v,status:'not-sampled',reason:'Prior capture only; no current evidence since reset.'} : v])),accepted:events.total,rejected,recordsRetained:ev.length,recordsOverwritten:events.lost,framesRetained:fr.length,framesOverwritten:frames.lost,anomaliesOverwritten:episodesLost,droppedClockRegistrations:ignoredClocks,droppedCapabilityRegistrations:ignoredCaps,openOrLastUnclosedInterval:prev!==null,
          unavailable:{presentation:'No physical display/scanout measurement. Callback wait includes opaque scheduling.',externalActivity:'Uninstrumented page, compositor, OS and browser tasks may occupy unknown time.',exclusive:'Inclusive minus recorded direct children only; missing/overwritten/sampled-out children stay in the parent.'}},
        scheduler:{reportedSkipped:limiterDrops,anomalyThresholdMs:threshold},budgets,
        accounting:{ordered:'main callback wall, other recorded main wall, evidenced wait, unknown. First-to-next callback-start intervals; parallel axes excluded. Null category has no evidence: the unallocated interval remains unknown, not 0 ms of real waiting or CPU time.',maxAbsBalanceErrorMs:budgets.length?Math.max(...budgets.map(b=>Math.abs(b.balanceErrorMs))):null,
          summaries:Object.fromEntries(['intervalMs','mainCallbackWallMs','outsideCallbackWallMs','confirmedWaitMs','unattributedMs'].map(k=>[k,durationStats(budgets.map(b=>b[k]))]))},
        parallel:parallel(ev),causal:dependencyPath(ev),aggregates:aggregate(ev),events:ev,anomalies};
    }
  };
  return sink;
}

// Scope to the single, actual PlatformFrameDriver instance. Untouched browsers, timers
// belonging to libraries, other games and normal gameplay never acquire wrapped globals.
const driverOwners=new WeakMap();
export function instrumentFrameDriver(driver,sink) {
  driverOwners.get(driver)?.();
  if(!driver || typeof driver._callback!=='function' || typeof driver.env?.requestAnimationFrame!=='function') {
    sink.capability('raf.driver',{status:'unavailable',reason:'Active platform driver not present on this game.'});return ()=>{};
  }
  const env=driver.env, originals=new Map(), installed=new Map();
  let enabled=true,queued=null,requestedAt=null,rafHandle=null,lastTimerId=null,requestEpoch=null;
  const main=(kind,start,end,opts={})=>sink.record({domain:'main',track:'main',kind,basis:'measured',clock:'main',frameId:sink.frameId,parentId:sink.frameSpanId,start,end,...opts});
  const wrap=(name,f)=>{let fn=driver[name]; if(typeof fn!=='function')return;const own=Object.hasOwn(driver,name);originals.set(name,{fn,own});driver[name]=f(fn);installed.set(name,driver[name]);};
  const view={get performance(){return env.performance;},get Date(){return env.Date;},get document(){return env.document;}};
  view.requestAnimationFrame=cb=>{
    if(!enabled)return env.requestAnimationFrame(cb);
    const a=sink.now(),handle=env.requestAnimationFrame(cb),b=sink.now();
    queued=main('raf.request',a,b,{partition:sink.frameId===null?'outside':'frame',after:lastTimerId?[lastTimerId]:[]});lastTimerId=null;
    requestedAt=b;rafHandle=handle;requestEpoch=sink.captureEpoch;return handle;
  };
  if(typeof env.cancelAnimationFrame==='function')view.cancelAnimationFrame=id=>{
    if(!enabled)return env.cancelAnimationFrame(id);
    const ret=env.cancelAnimationFrame(id), t=sink.now();
    main('raf.cancel',t,t,{after:queued&&id===rafHandle?[queued]:[]});if(id===rafHandle){queued=null;requestedAt=null;rafHandle=null;}
    return ret;
  };
  if(typeof env.setTimeout==='function')view.setTimeout=(cb,delay)=>{
    if(!enabled)return env.setTimeout(cb,delay);
    const start=sink.now(), request=sink.nextId('timer'),epoch=sink.captureEpoch;
    const handle=env.setTimeout(function(...args){
      if(!enabled||epoch!==sink.captureEpoch)return Reflect.apply(cb,this,args);
      const at=sink.now(),wake=sink.nextId('wake');lastTimerId=wake;
      main('fps.timer.pending',start,at,{track:'scheduler',after:[request],execution:false,evidence:'Timer armed until callback entry, not evidenced idle CPU.'});
      main('fps.timer.wake',at,at,{id:wake,after:[request]});
      try{return Reflect.apply(cb,this,args);}finally{main('fps.timer.callback',at,sink.now(),{partition:'outside',execution:true,after:[wake]});lastTimerId=null;}
    },delay);
    main('fps.timer.request',start,sink.now(),{id:request,partition:sink.frameId===null?'outside':'frame',evidence:'Requested delay '+delay+' ms; not a display deadline.'});return handle;
  };
  if(typeof env.clearTimeout==='function')view.clearTimeout=id=>{
    if(!enabled)return env.clearTimeout(id);
    const a=sink.now(),ret=env.clearTimeout(id);main('fps.timer.cancel',a,sink.now(),{partition:sink.frameId===null?'outside':'frame'});return ret;
  };
  wrap('_callback',fn=>function(stamp,generation){
    if(!enabled||generation!==this.generation||!this.running||!this.owner.active||this.disposed)return fn.apply(this,arguments);
    const sameEpoch=requestEpoch===sink.captureEpoch,req=sameEpoch?queued:null,requested=sameEpoch?requestedAt:null;queued=null;requestedAt=null;rafHandle=null;
    const token=sink.beginFrame(stamp,req);
    if(token&&finite(requested))main('raf.pending',requested,token.start,{track:'scheduler',execution:false,after:req?[req]:[],evidence:'Request accepted to callback entry; scheduling and VSync/display waits are inseparable.'});
    try{return fn.apply(this,arguments);}finally{sink.endFrame(token);}
  });
  wrap('_scheduleNext',fn=>function(time){
    if(!enabled)return fn.apply(this,arguments);
    const old=this.nextDeadline,priorInterval=this.frameInterval,start=sink.now();
    try{return fn.apply(this,arguments);}finally{
      const end=sink.now(),rate=this.frameInterval;
      main('fps.scheduleNext',start,end,{partition:'frame',evidence:rate>0?'intervalMs='+rate+' nextDeadline='+this.nextDeadline:'display-driven, no application timer cap'});
      if(rate>0&&rate===priorInterval&&finite(old)&&finite(this.nextDeadline)&&this.nextDeadline-old>rate*1.5){
        const count=Math.max(1,Math.round((this.nextDeadline-old)/rate)-1);
        main('fps.deadlinesAdvanced',end,end,{evidence:'Estimated elapsed slots='+count+' from previous and next deadlines, not confirmed scanouts.',basis:'estimated'});
      }
    }
  });
  wrap('reset',fn=>function(reason){
    if(!enabled)return fn.apply(this,arguments);
    const a=sink.now();try{return fn.apply(this,arguments);}finally{
      main('scheduler.discontinuity',a,sink.now(),{partition:sink.frameId===null?'outside':'frame',evidence:String(reason)});
      queued=null;requestedAt=null;lastTimerId=null;rafHandle=null;sink.discontinuity();
    }
  });
  driver.env=view;
  sink.capability('raf.driver',{status:'measured',scope:'attachment',reason:'Owned platform rAF registration, entry/exit, cancellation and explicit FPS timer. Requests already pending at attachment have no registration sample.'});
  sink.capability('display.present',{status:'unavailable',reason:'Browser rAF timestamp is retained separately; no physical scanout/VSync timing API.'});
  const release=()=>{
    if(!enabled)return;enabled=false;if(driverOwners.get(driver)===release)driverOwners.delete(driver);if(driver.env===view)driver.env=env;
    for(const [name,{fn,own}] of originals)if(driver[name]===installed.get(name)){if(own)driver[name]=fn;else delete driver[name];}
  };
  driverOwners.set(driver,release);return release;
}

// Lossless Copy representation: descriptors, string evidence and archived anomaly events
// are stored once. Absolute doubles are never rounded or quantized. Aggregates, budgets,
// coverage and inferred-vs-measured labels stay directly readable in the JSON.
const descriptorKeys=['domain','track','kind','clock','basis','partition','execution','blocking'];
const rowKeys=['descriptor','id','start','end','frameId','parentId','taskId','stepId','after','evidenceIndex','uncertaintyMs','mainStartOverride','mainEndOverride','placementErrorOverride','durationOverride'];
export function packTimelineForCopy(raw) {
  if(!raw)return null;
  const all=[],indices=new Map(),descriptors=[],descIds=new Map(),evidence=[],eIds=new Map();
  const index=e=>{if(indices.has(e))return indices.get(e);const i=all.length;all.push(e);indices.set(e,i);return i;};
  for(const e of raw.events)index(e);
  const anomalies=raw.anomalies.map(({events,...rest})=>({...rest,eventIndices:events.map(index)}));
  const rows=all.map(e=>{
    const d=descriptorKeys.map(k=>e[k]),dk=JSON.stringify(d);let descriptor=descIds.get(dk);
    if(descriptor===undefined){descriptor=descriptors.length;descIds.set(dk,descriptor);descriptors.push(d);}
    let ev=null;if(e.evidence!==null){if(!eIds.has(e.evidence)){eIds.set(e.evidence,evidence.length);evidence.push(e.evidence);}ev=eIds.get(e.evidence);}
    const inferred=e.clock==='main'&&getBounds(e.start,e.end);
    const duration=getBounds(e.start,e.end)&&['measured','estimated'].includes(e.basis)?e.end-e.start:null;
    const row=[descriptor,e.id,e.start,e.end,e.frameId,e.parentId,e.taskId,e.stepId,e.after.length?e.after:null,ev,e.uncertaintyMs,
      inferred?null:e.mainStart,inferred?null:e.mainEnd,inferred?null:e.placementErrorMs,e.ms===duration?null:e.ms];
    while(row.at(-1)===null)row.pop();return row;
  });
  const {events:unused,...remaining}=raw;
  return {...remaining,anomalies,eventTable:{format:'iw-event-table/1',activeCount:raw.events.length,descriptorKeys,rowKeys,descriptors,evidence,rows,
    decode:'Null trailing cells are omitted. For main-clock placed spans mainStart/End = start/end and placementError = uncertainty or 0. Duration defaults to end-start for placed measured/estimated spans; otherwise null. Anomaly eventIndices reference these rows.'}};
}
// Kept as a small reader for programs/tests consuming the shared JSON, not executed on Copy.
export function expandTimelineEvents(packed) {
  const {eventTable:t,...raw}=packed;if(t?.format!=='iw-event-table/1')throw Error('Unknown INKWAVE event table');
  const all=t.rows.map(r=>{
    const [di,id,start=null,end=null,frameId=null,parentId=null,taskId=null,stepId=null,after,ev,uncertaintyMs=null,offsetStart,offsetEnd,error,ms]=r;
    const d=Object.fromEntries(t.descriptorKeys.map((k,i)=>[k,t.descriptors[di][i]]));
    const placed=getBounds(start,end),main=placed&&d.clock==='main';
    return {...d,id,start,end,frameId,parentId,taskId,stepId,after:after??[],evidence:ev==null?null:t.evidence[ev],uncertaintyMs,
      mainStart:main?start:offsetStart??null,mainEnd:main?end:offsetEnd??null,
      placementErrorMs:main?(uncertaintyMs??0):error??null,
      ms:ms??(placed&&['measured','estimated'].includes(d.basis)?end-start:null)};
  });
  return {...raw,events:all.slice(0,t.activeCount),anomalies:raw.anomalies.map(({eventIndices,...ep})=>({...ep,events:eventIndices.map(i=>all[i])}))};
}
