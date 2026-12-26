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
export function partitionFrame(start,end,events,unknownRanges=null) {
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
  const accumulate=t=>{
    const k=active.findIndex(v=>v>0); totals[k<0?3:k]+=t-prev;
    if(unknownRanges&&k<0&&t>prev)unknownRanges.push([prev,t]);
    prev=t;
  };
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
  return {observedPairs:pairs,trackLimitDrops,unplacedSamples:unplaced,meaning:'Conditional bounds for retained, placed execution only, under the recorded clock calibration and precision; unknown browser clock rounding is not bounded. Unplaced GPU elapsed queries never imply physical overlap.'};
}

const CALLBACK_KINDS=new Set(['raf.callback','fixture.raf.callback','frame-ahead.callback']);
const RAF_KINDS=new Set([...CALLBACK_KINDS,'raf.request','raf.pending','raf.posted-frame.pending','raf.cancel','raf.arrival-without-game-frame',
  'fps.timer.pending','fps.timer.request','fps.timer.wake','fps.timer.callback','fps.timer.cancel','scheduler.discontinuity']);
const evidenceTypes=['longtask','long-animation-frame','event','gc'];
const evidenceKinds={longtask:'browser.longTask','long-animation-frame':'browser.longAnimationFrame',
  event:'browser.event.dispatch',gc:'browser.reportedGC'};
const domainCounts=()=>Object.fromEntries([...domains].map(d=>[d,0]));
const overlaps=(e,a,b)=>getBounds(e.mainStart,e.mainEnd) &&
  (e.mainStart===e.mainEnd?e.mainStart>=a&&e.mainStart<b:e.mainStart<b&&e.mainEnd>a);
const archiveLane=e=>e.domain==='main'&&RAF_KINDS.has(e.kind)?'scheduler':e.domain;
const lowerRank=(a,score,weight)=>a.score<score||a.score===score&&a.weight<weight;
const isMatchRoundTrip=e=>e.domain==='main'&&e.track==='worker:match'&&e.kind==='worker-round-trip'&&
  e.clock==='main'&&e.basis==='measured'&&e.taskId!==null;
const attachedLocalMatchSpan=(ep,e)=>e.domain==='worker'&&e.track==='worker:match'&&e.basis==='measured'&&
  (e.kind==='worker-simulate'||e.kind==='worker-pack-reply')&&!getBounds(e.mainStart,e.mainEnd)&&ep.rttTasks.has(e.taskId);

export function createDebugTimeline({now=()=>performance.now(),mode='light',eventLimit=2048,frameLimit=120,anomalyMs=50,sampleEvery=8,anomalyLimit=3,anomalyEventLimit=384}={}) {
  const events=new Ring(bound(eventLimit,8,8192,2048)), frames=new Ring(bound(frameLimit,4,512,120));
  const maxEpisodes=bound(anomalyLimit,1,8,3), maxEpisodeEvents=bound(anomalyEventLimit,8,2048,384);
  const clocks=new Map(), caps=new Map(), retainedIds=new Set();const episodes=[];
  // Reference-only rings do not enlarge normal producer records. One verbose
  // main lane cannot erase scheduler envelopes or independent late observations.
  const prePins={scheduler:new Ring(48),main:new Ring(64),worker:new Ring(24),gpu:new Ring(24),browser:new Ring(24)};
  const admitted=domainCounts(), overwritten=domainCounts();
  const maxIntervalProofs=96; let pendingProofs=[],proofCapDrops=0,lateProofs=0,latestClosure=null;
  const browserRows=new Ring(192);
  const browserCounts=Object.fromEntries(evidenceTypes.map(k=>[k,{seen:0,accepted:0,preCapture:0,invalid:0,overwritten:0,scriptsSeen:0,scriptsOmitted:0}]));
  const sideQuota=Math.max(1,Math.floor(maxEpisodeEvents/8));
  const schedulerQuota=Math.max(2,Math.min(Math.floor(maxEpisodeEvents/2),Math.max(6,Math.floor(maxEpisodeEvents/4))));
  const laneQuotas={scheduler:schedulerQuota,main:maxEpisodeEvents-schedulerQuota-sideQuota*3,
    worker:sideQuota,gpu:sideQuota,browser:sideQuota};
  let browserBoundary=null;
  let comparisonReader=null;
  let seq=0,frameId=0,sampleThroughId=0,active=null,prev=null,rejected=0,limiterDrops=0,episodesLost=0,episodesNotAdmitted=0,episodesPromoted=0,epoch=0,ignoredCaps=0,ignoredClocks=0;
  const forensic=mode==='forensic', every=forensic?1:bound(sampleEvery,1,256,8);
  const threshold=finite(anomalyMs)&&anomalyMs>0?anomalyMs:50;
  function belongs(ep,e) {
    if(getBounds(e.mainStart,e.mainEnd)){
      const error=e.placementErrorMs??0;
      return overlaps(e,ep.start,ep.end??Infinity)||error>0&&
        e.mainStart-error<(ep.end??Infinity)&&e.mainEnd+error>ep.start;
    }
    return attachedLocalMatchSpan(ep,e)||
      Number.isSafeInteger(e.frameId)&&e.frameId>=ep.firstId&&e.frameId<=ep.lastId;
  }
  function retain(ep,e,sequence) {
    if(ep.ids.has(e.id))return;
    const lane=archiveLane(e), rows=ep.rows[lane], limit=laneQuotas[lane];
    // Finish/entry markers outrank ordinary scheduling events. Separately
    // preserve the full interval envelopes below even with tiny event budgets.
    const trigger=overlaps(e,ep.triggerStart,ep.triggerEnd)||e.frameId===ep.id;
    const attached=attachedLocalMatchSpan(ep,e);
    const score=CALLBACK_KINDS.has(e.kind)?4:trigger?3:attached?2:1;
    const weight=e.basis==='measured'&&e.ms>0
      ? getBounds(e.mainStart,e.mainEnd)?intersect(e.mainStart,e.mainEnd,ep.triggerStart,ep.triggerEnd)
        : trigger||attached?e.ms:0
      : 0;
    const weakest=ep.weakest[lane], weakestRow=rows[weakest];
    if(rows.length<limit){
      if(!weakestRow||lowerRank({score,weight},weakestRow.score,weakestRow.weight))ep.weakest[lane]=rows.length;
      rows.push({e,score,weight,sequence});ep.ids.add(e.id);
      if(isMatchRoundTrip(e))ep.rttTasks.add(e.taskId);
      return;
    }
    ep.dropped[lane]++;
    if(!lowerRank(weakestRow,score,weight))return;
    ep.ids.delete(weakestRow.e.id);
    if(isMatchRoundTrip(weakestRow.e)){
      // An attachment is only eligible while its RTT remains in the archive.
      // Release retired rows now so they cannot crowd out another task's evidence.
      const task=weakestRow.e.taskId, worker=ep.rows.worker;
      for(let i=worker.length-1;i>=0;i--){
        const local=worker[i].e;
        const frameAttached=Number.isSafeInteger(local.frameId)&&local.frameId>=ep.firstId&&local.frameId<=ep.lastId;
        if(local.taskId===task&&attachedLocalMatchSpan(ep,local)&&!frameAttached){
          worker.splice(i,1);ep.ids.delete(local.id);ep.workerAttachmentsRetired++;
        }
      }
      ep.rttTasks.delete(task);
      ep.weakest.worker=worker.reduce((min,x,i)=>lowerRank(x,worker[min].score,worker[min].weight)?i:min,0);
    }
    rows[weakest]={e,score,weight,sequence};ep.ids.add(e.id);
    if(isMatchRoundTrip(e))ep.rttTasks.add(e.taskId);
    ep.weakest[lane]=rows.reduce((min,x,i)=>lowerRank(x,rows[min].score,rows[min].weight)?i:min,0);
  }
  function anomaly(id,start,end){
    sampleThroughId=Math.max(sampleThroughId,id+2);
    const gap=end-start, prior=episodes.find(e=>id>=e.firstId&&id<=e.lastId&&!e.cutOff);
    if(prior){
      if(gap<=prior.gapMs){prior.overThresholdInCluster++;return;}
      // A larger neighboring gap becomes the actual trigger. Recenter both
      // candidate selection and the two subsequent callback envelopes.
      episodes.splice(episodes.indexOf(prior),1);episodesPromoted++;
    }
    if(episodes.length===maxEpisodes){
      const weakest=episodes.reduce((a,b,i)=>b.maxObservedGapMs<episodes[a].maxObservedGapMs?i:a,0);
      if(gap<episodes[weakest].maxObservedGapMs){episodesNotAdmitted++;return;}
      episodes.splice(weakest,1);episodesLost++;
    }
    const recent=frames.values().map(f=>f.envelope),first=recent.find(f=>f.id>=id-2);
    const keys=Object.keys(laneQuotas);
    const ep={id,firstId:Math.max(1,id-2),lastId:id+2,start:first?.start??start,end:null,triggerStart:start,triggerEnd:end,gapMs:end-start,
      envelopes:recent.filter(f=>f.id>=id-2),rows:Object.fromEntries(keys.map(k=>[k,[]])),ids:new Set(),rttTasks:new Set(),workerAttachmentsRetired:0,
      dropped:Object.fromEntries(keys.map(k=>[k,0])),weakest:Object.fromEntries(keys.map(k=>[k,0])),
      cutOff:false,maxObservedGapMs:gap,overThresholdInCluster:1+(prior?.overThresholdInCluster??0),
      historyAlreadyOverwritten:events.lost>0,
      pinOverwritten:Object.fromEntries(keys.map(k=>[k,prePins[k].lost])),
      reason:'callback-start gap exceeds threshold; cause not established'};
    episodes.push(ep);
    // Merge by record identity so a reference present in both rings is only
    // offered once. All memory is bounded independently of capture length.
    const history=new Map();
    if(prior)for(const group of Object.values(prior.rows))for(const item of group)history.set(item.sequence,item.e);
    for(const pin of Object.values(prePins))for(const item of pin.values())history.set(item.sequence,item.e);
    const recentEvents=events.values(),base=events.total-recentEvents.length;
    recentEvents.forEach((e,i)=>history.set(base+i,e));
    for(const [sequence,e] of [...history].sort((a,b)=>a[0]-b[0]))if(belongs(ep,e))retain(ep,e,sequence);
  }
  // Construction alone must not read the clock: a probe may be disposed
  // before its optional browser observers are ever installed.
  function beginBrowserCapture(at) {
    if(browserBoundary!==null)return;
    const start=at??now();
    if(finite(start))browserBoundary=start;
  }
  function observeBrowserEntry(type,entry) {
    if(!evidenceTypes.includes(type)||!entry)return false;
    const audit=browserCounts[type];audit.seen++;
    const start=entry.startTime,duration=entry.duration,end=start+duration;
    if(!finite(start)||!finite(duration)||duration<0||!getBounds(start,end)){audit.invalid++;return false;}
    beginBrowserCapture();
    if(browserBoundary!==null&&start<browserBoundary){audit.preCapture++;return false;}
    let a=start,b=end,detail=null;
    if(type==='event'){
      a=entry.processingStart;b=entry.processingEnd;
      if(!getBounds(a,b)||a<start){audit.invalid++;return false;}
      detail={inputToDispatchMs:a-start}; // Event Timing duration is rounded, not a dispatch endpoint.
    }else if(type==='long-animation-frame'){
      const render=entry.renderStart, style=entry.styleAndLayoutStart;
      detail={
        renderStartMs:finite(render)&&render>0&&render>=start&&render<=end?render:null,
        styleAndLayoutStartMs:finite(style)&&style>0&&style>=start&&style<=end?style:null,
        styleDurationMs:finite(entry.styleDuration)&&entry.styleDuration>=0?entry.styleDuration:null,
        layoutDurationMs:finite(entry.layoutDuration)&&entry.layoutDuration>=0?entry.layoutDuration:null,
        scripts:[]
      };
      const scripts=entry.scripts;
      if(Array.isArray(scripts)){
        const n=Math.min(scripts.length,8);audit.scriptsSeen+=scripts.length;audit.scriptsOmitted+=scripts.length-n;
        for(let i=0;i<n;i++){
          const script=scripts[i];
          const sa=script?.startTime,sb=sa+script?.duration,ex=script?.executionStart;
          if(!getBounds(sa,sb)||sa<start||sb>end){audit.scriptsOmitted++;continue;}
          const force=script.forcedStyleAndLayoutDuration;
          detail.scripts.push({startMs:sa,endMs:sb,executionStartMs:finite(ex)&&ex>0&&ex>=sa&&ex<=sb?ex:null,
            forcedStyleAndLayoutMs:finite(force)&&force>=0?force:null});
        }
      }
    }
    const old=browserRows.buf[browserRows.total%browserRows.buf.length];
    if(old)browserCounts[old.type].overwritten++;
    browserRows.push({type,startMs:a,endMs:b,detail});audit.accepted++;
    sink.capability('browser.'+type,{status:'measured',reason:'Browser-delivered qualifying entries only; categories overlap and do not replace the unknown parts of the budget.'});
    // Existing phase observer owns LoAF/Event/GC rows. Long Task has one
    // existing observer but did not have a row in the common timeline.
    if(type==='longtask')sink.record({domain:'browser',track:'browser-observer',kind:evidenceKinds[type],
      clock:'main',basis:'measured',start:a,end:b,execution:false,evidence:'Long Task Timing envelope; thresholds and nested/other page work not attributed to game JS.'});
    return true;
  }
  const sink={
    now, beginBrowserCapture, observeBrowserEntry, mode:forensic?'forensic':'light',
    get captureEpoch(){return epoch;},
    get sampled(){return active!==null && (forensic||active.id%every===1%every||active.id<=sampleThroughId);},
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
      const sequence=events.total,old=events.buf[sequence%events.buf.length];
      if(old){retainedIds.delete(old.id);overwritten[old.domain]++;}
      retainedIds.add(id);admitted[e.domain]++;
      events.push(e);prePins[archiveLane(e)].push({e,sequence});
      if(e.domain==='main'&&e.track==='main'&&e.clock==='main'&&e.basis==='measured'&&
        (e.partition==='outside'||e.partition==='wait'&&e.blocking&&e.evidence)&&placed){
        if(latestClosure!==null&&e.start<latestClosure)lateProofs++;
        if(prev&&e.end>=prev.start){
          if(pendingProofs.length<maxIntervalProofs)pendingProofs.push(e);
          else proofCapDrops++;
        }
      }
      for(const ep of episodes)if(belongs(ep,e))retain(ep,e,sequence);return id;
    },
    beginFrame(stamp,requestId=null,source='platform',dispatch=null) {
      const start=now();if(!finite(start))return null;
      beginBrowserCapture(start);
      const id=++frameId;
      if(prev&&start>=prev.start){
        const f={id:prev.id,span:prev.span,start:prev.start,callbackEnd:prev.end,end:start,source:prev.source,
          disposition:prev.disposition,rafTimestamp:prev.stamp,nextRafTimestamp:finite(stamp)?stamp:null,requestId:prev.requestId,
          ...(prev.dispatch?{dispatch:prev.dispatch}:{})};
        const body={domain:'main',track:'main',clock:'main',basis:'measured',partition:'frame',start:f.start,end:f.callbackEnd};
        const unknown=[];
        const budget=partitionFrame(f.start,f.end,[body,...pendingProofs],unknown);
        frames.push({envelope:f,budget,unknown});
        latestClosure=start;
        pendingProofs=pendingProofs.filter(e=>e.end>start);
        for(const ep of episodes)if(ep.end===null&&prev.id<=ep.lastId&&prev.id>=ep.firstId){
          ep.envelopes.push(f);
          if(prev.id===ep.lastId)ep.end=start;
        }
        if(start-prev.start>=threshold)anomaly(prev.id,prev.start,start);
      }
      active={id,span:sink.nextId('raf'),disposition:'no-game-frame-report',source:source==='offline-ab-fixture'?source:'platform',start,end:null,stamp:finite(stamp)?stamp:null,requestId,
        dispatch:dispatch?{
          path:dispatch.path,
          requestToEntryMs:finite(dispatch.requestedAt)&&start>=dispatch.requestedAt?start-dispatch.requestedAt:null,
          requestToRafTimestampMs:finite(dispatch.requestedAt)&&finite(stamp)?stamp-dispatch.requestedAt:null,
          rafTimestampToEntryMs:finite(stamp)?start-stamp:null,
          browserRafEntryMs:finite(dispatch.browserRafEntry)&&dispatch.browserRafEntry<=start?dispatch.browserRafEntry:null,
          requestToBrowserRafEntryMs:finite(dispatch.requestedAt)&&finite(dispatch.browserRafEntry)&&
            dispatch.browserRafEntry>=dispatch.requestedAt&&dispatch.browserRafEntry<=start?dispatch.browserRafEntry-dispatch.requestedAt:null,
          browserRafEntryToGameEntryMs:finite(dispatch.browserRafEntry)&&dispatch.browserRafEntry<=start?start-dispatch.browserRafEntry:null,
          timerPendingMs:dispatch.timer?.pending??null,
          timerPastRequestedDelayMs:dispatch.timer?.pastRequestedDelay??null,
          visible:dispatch.visible,focused:dispatch.focused
        }:null};prev=active;return active;
    },
    endFrame(token) {
      if(!token||active!==token)return;const end=now();active.end=finite(end)?end:null;
      sink.record({id:active.span,domain:'main',track:'main',kind:active.source==='platform'?(active.dispatch?.path==='frame-ahead-timer'?'frame-ahead.callback':'raf.callback'):'fixture.raf.callback',clock:'main',basis:'measured',start:active.start,end:active.end,frameId:active.id,
        partition:'frame',execution:true,after:active.requestId?[active.requestId]:[],evidence:'Synchronous callback envelope; includes preemption, not CPU instruction time.'});
      active=null;
    },
    discontinuity(){
      if(active)sink.endFrame(active);
      const at=now();
      for(const ep of episodes)if(ep.end===null){
        ep.end=finite(at)?Math.max(ep.triggerEnd,at):ep.triggerEnd; ep.cutOff=true;
      }
      prev=null;pendingProofs=[];sampleThroughId=0;
    },
    markSkip(){limiterDrops++;if(active)active.disposition='explicit-cap-skip';},
    markGameFrameReported(){if(active)active.disposition='game-frame-reported';},
    reset(){
      epoch++;const boundary=now();browserBoundary=finite(boundary)?boundary:null;
      clocks.clear();ignoredCaps=ignoredClocks=0;retainedIds.clear();events.clear();frames.clear();episodes.length=0;
      for(const pin of Object.values(prePins))pin.clear();
      pendingProofs=[];proofCapDrops=lateProofs=0;latestClosure=null;browserRows.clear();
      for(const d of domains)admitted[d]=overwritten[d]=0;
      for(const audit of Object.values(browserCounts))for(const k of Object.keys(audit))audit[k]=0;
      frameId=0;seq=sampleThroughId=0;active=prev=null;rejected=limiterDrops=episodesLost=episodesNotAdmitted=episodesPromoted=0;
    },
    report() {
      const ev=events.values(),closed=frames.values(),fr=closed.map(f=>f.envelope);
      const retainedAlignedByClock=Object.create(null);
      for(const e of ev)if(clocks.has(e.clock)&&mainRange(e))retainedAlignedByClock[e.clock]=(retainedAlignedByClock[e.clock]||0)+1;
      const browser=browserRows.values(),browserRanges=Object.fromEntries(evidenceTypes.map(k=>[k,[]]));
      for(const row of browser)browserRanges[row.type].push([row.startMs,row.endMs]);
      const budgets=closed.map(({envelope:f,budget,unknown})=>{
        if(!browser.length)return {...f,...budget};
        const overlap={}; const all=[];
        for(const [type,ranges] of Object.entries(browserRanges)){
          const cuts=[];
          for(const [a,b] of unknown)for(const [s,e] of ranges)if(intersect(a,b,s,e)>0)cuts.push([Math.max(a,s),Math.min(b,e)]);
          if(cuts.length){overlap[type]=unionLength(cuts);all.push(...cuts);}
        }
        // Corroboration, not reallocation: browser sources overlap each other
        // and are not proof of how the rest of the bracket was spent.
        return {...f,...budget,...(all.length?{browserEvidenceOverUnknown:{unionMs:unionLength(all),byTypeMs:overlap}}:{})};
      });
      const lanes=Object.fromEntries([...domains].map(d=>{const v=ev.filter(e=>e.domain===d);return [d,{records:v.length,
        acceptedSinceReset:admitted[d],overwrittenSinceReset:overwritten[d],
        measuredDurations:v.filter(e=>e.basis==='measured'&&e.ms!==null).length,estimatedDurations:v.filter(e=>e.basis==='estimated'&&e.ms!==null).length,mainPlaced:v.filter(e=>mainRange(e)).length,unavailable:v.filter(e=>e.basis==='unavailable').length,notSampled:v.filter(e=>e.basis==='not-sampled').length}];}));
      const anomalyCandidates=(ep,rows)=>{
        const t0=ep.triggerStart,t1=ep.triggerEnd;
        const best=new Map(),brackets=new Map();
        for(const e of rows){
          if(CALLBACK_KINDS.has(e.kind)||e.basis!=='measured'||!(e.ms>0)||!overlaps(e,t0,t1))continue;
          const occupied=e.execution===true||e.execution!==false&&e.domain==='main'&&e.track==='main'&&['frame','outside'].includes(e.partition);
          const descriptive=e.domain==='browser'||e.domain==='main'&&['gl-api','render-cpu','scheduler'].includes(e.track);
          const target=occupied?best:descriptive?brackets:null;
          if(!target)continue;
          const k=e.domain+':'+e.track,nominalOverlapMs=intersect(t0,t1,e.mainStart,e.mainEnd);
          if(!target.has(k)||target.get(k).nominalOverlapMs<nominalOverlapMs)target.set(k,{id:e.id,kind:e.kind,ms:e.ms,nominalOverlapMs,placementErrorMs:e.placementErrorMs,track:e.track,domain:e.domain});
        }
        const leading=map=>[...map.values()].sort((a,b)=>b.nominalOverlapMs-a.nominalOverlapMs).slice(0,8);
        return {status:best.size||brackets.size?'observed-contributors-not-proven-causes':'unavailable',
          largestOccupiedSpanPerTrack:leading(best),largestObservedBracketPerTrack:leading(brackets)};
      };
      const anomalies=episodes.map(ep=>{
        const rows=Object.values(ep.rows).flat().sort((a,b)=>a.sequence-b.sequence)
          .map(x=>x.e).filter(e=>belongs(ep,e));
        const counts=Object.fromEntries(Object.keys(laneQuotas).map(k=>[k,{retained:rows.filter(e=>archiveLane(e)===k).length,
          droppedOnBudget:ep.dropped[k],preHistoryPinOverwritten:ep.pinOverwritten[k],capacity:laneQuotas[k]}]));
        return {frameId:ep.id,range:[ep.firstId,ep.lastId],start:ep.start,end:ep.end,postWindowComplete:ep.end!==null&&!ep.cutOff,
          cutOffByDiscontinuity:ep.cutOff,maxObservedGapMs:ep.maxObservedGapMs,overThresholdInCluster:ep.overThresholdInCluster,
          historyAlreadyOverwritten:ep.historyAlreadyOverwritten,recordsDropped:Object.values(ep.dropped).reduce((a,b)=>a+b,0),
          retentionByLane:counts,frameEnvelopes:ep.envelopes.slice(),
          workerAttachedWithoutPlacement:rows.filter(e=>attachedLocalMatchSpan(ep,e)).length,
          workerAttachmentsRetiredWithRtt:ep.workerAttachmentsRetired,reason:ep.reason,gapMs:ep.gapMs,
          events:rows,candidates:anomalyCandidates(ep,rows),causal:dependencyPath(rows)};
      });
      let comparison; if(comparisonReader){try{comparison=comparisonReader();}catch{comparison={status:'unavailable',reason:'Comparison snapshot failed'};}}
      return {schema:'inkwave-timeline-v1',comparison,captureEpoch:epoch,mode:sink.mode,sampleEvery:every,units:'milliseconds',
        clockConvention:'local monotonic + offset = main monotonic. Placement errors do not include unknown UA clock rounding. No mapping is fabricated for elapsed-only GPU samples.',
        clocks:Object.fromEntries(clocks),coverage:{lanes,
          retainedAlignedByRegisteredClock:Object.fromEntries([...clocks.keys()].map(k=>[k,retainedAlignedByClock[k]??0])),
          capabilities:Object.fromEntries(Array.from(caps,([k,v])=>[k,v.lastUpdatedEpoch!==epoch && v.scope!=='attachment' && (v.status==='measured'||v.status==='estimated')
          ? {...v,status:'not-sampled',reason:'Prior capture only; no current evidence since reset.'} : v])),accepted:events.total,rejected,recordsRetained:ev.length,recordsOverwritten:events.lost,framesRetained:fr.length,framesOverwritten:frames.lost,anomaliesOverwritten:episodesLost,lowerPriorityAnomaliesNotRetained:episodesNotAdmitted,neighborAnomaliesPromoted:episodesPromoted,droppedClockRegistrations:ignoredClocks,droppedCapabilityRegistrations:ignoredCaps,openOrLastUnclosedInterval:prev!==null,
          unavailable:{presentation:'No physical display/scanout measurement. Callback wait includes opaque scheduling.',externalActivity:'Uninstrumented page, compositor, OS and browser tasks may occupy unknown time.',exclusive:'Inclusive minus recorded direct children only; missing/overwritten/sampled-out children stay in the parent.'}},
        scheduler:{reportedSkipped:limiterDrops,anomalyThresholdMs:threshold,
          requestToEntry:durationStats(fr.map(f=>f.dispatch?.requestToEntryMs)),
          requestToBrowserRafEntry:durationStats(fr.map(f=>f.dispatch?.requestToBrowserRafEntryMs)),
          postedFrameDelay:durationStats(fr.map(f=>f.dispatch?.path?.endsWith('posted-frame')?f.dispatch.browserRafEntryToGameEntryMs:null)),
          timestampToEntrySigned:durationStats(fr.map(f=>f.dispatch?.rafTimestampToEntryMs)),
          timestampCadence:durationStats(fr.map(f=>finite(f.rafTimestamp)&&finite(f.nextRafTimestamp)&&f.nextRafTimestamp>=f.rafTimestamp?f.nextRafTimestamp-f.rafTimestamp:null)),
          timerPastRequestedDelaySigned:durationStats(fr.map(f=>f.dispatch?.timerPastRequestedDelayMs)),
          caveat:'Browser rAF entry and game callback entry are distinct. FrameAhead timers have no browser timestamp; covered rAF arrivals are separate events. Brackets do not measure exclusive task time, VSync, presentation, idle, GC or GPU wait.'},
        browserCorrelation:{entries:browser,counters:Object.fromEntries(Object.entries(browserCounts).map(([k,v])=>[k,{...v}])),
          recordsRetained:browser.length,recordsOverwritten:browserRows.lost,
          caveat:'Thresholded observer entries may overlap each other and recorded CPU. Reported overlap with unknown is descriptive and does not subtract time. LoAF render/style starts are markers, and nullable style/layout durations are reported only if exposed by the browser; no source URLs or input targets retained.'},
        budgets,
        accounting:{ordered:'main callback wall, other recorded main wall, evidenced wait, unknown. First-to-next callback-start intervals; parallel axes excluded. Null category has no evidence: the unallocated interval remains unknown, not 0 ms of real waiting or CPU time.',maxAbsBalanceErrorMs:budgets.length?Math.max(...budgets.map(b=>Math.abs(b.balanceErrorMs))):null,
          summaries:Object.fromEntries(['intervalMs','mainCallbackWallMs','outsideCallbackWallMs','confirmedWaitMs','unattributedMs'].map(k=>[k,durationStats(budgets.map(b=>b[k]))])),
          observedBudgetMeans:{denominator:budgets.length,outsideLimitPerPendingFrame:maxIntervalProofs,
            proofCapDrops,lateProofRecordsNotBackfilled:lateProofs,
            meaning:'Same denominator for each contribution. Null is zero observed, not zero real work. Budgets freeze at interval closure using the actual callback body and recorded outside/blocking proof; late evidence never changes them.',
            ms:Object.fromEntries(['intervalMs','mainCallbackWallMs','outsideCallbackWallMs','confirmedWaitMs','unattributedMs']
              .map(k=>[k,budgets.length?budgets.reduce((sum,b)=>sum+(b[k]??0),0)/budgets.length:null]))}},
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
  let enabled=true,queued=null,requestedAt=null,rafHandle=null,lastTimer=null,rafTimer=null,requestEpoch=null;
  let delivery=null,delivering=null;
  const takeRafRequest=()=>{
    const current=requestEpoch===sink.captureEpoch;
    const request={id:current?queued:null,at:current?requestedAt:null,timer:current?rafTimer:null};
    queued=null;requestedAt=null;rafHandle=null;rafTimer=null;requestEpoch=null;
    return request;
  };
  const main=(kind,start,end,opts={})=>sink.record({domain:'main',track:'main',kind,basis:'measured',clock:'main',frameId:sink.frameId,parentId:sink.frameSpanId,start,end,...opts});
  const wrap=(name,f)=>{let fn=driver[name]; if(typeof fn!=='function')return;const own=Object.hasOwn(driver,name);originals.set(name,{fn,own});driver[name]=f(fn);installed.set(name,driver[name]);};
  const view={get performance(){return env.performance;},get Date(){return env.Date;},get document(){return env.document;}};
  view.requestAnimationFrame=cb=>{
    if(!enabled)return env.requestAnimationFrame(cb);
    const a=sink.now(),handle=env.requestAnimationFrame(cb),b=sink.now();
    queued=main('raf.request',a,b,{partition:sink.frameId===null?'outside':'frame',after:lastTimer?[lastTimer.id]:[]});rafTimer=lastTimer;
    requestedAt=b;rafHandle=handle;requestEpoch=sink.captureEpoch;return handle;
  };
  if(typeof env.cancelAnimationFrame==='function')view.cancelAnimationFrame=id=>{
    if(!enabled)return env.cancelAnimationFrame(id);
    const ret=env.cancelAnimationFrame(id), t=sink.now();
    main('raf.cancel',t,t,{after:queued&&id===rafHandle?[queued]:[]});if(id===rafHandle){queued=null;requestedAt=null;rafHandle=null;rafTimer=null;}
    return ret;
  };
  if(typeof env.setTimeout==='function')view.setTimeout=(cb,delay)=>{
    if(!enabled)return env.setTimeout(cb,delay);
    const start=sink.now(), request=sink.nextId('timer'),epoch=sink.captureEpoch;
    const handle=env.setTimeout(function(...args){
      if(!enabled||epoch!==sink.captureEpoch)return Reflect.apply(cb,this,args);
      const at=sink.now(),wake=sink.nextId('wake'), pending=at-start;
      lastTimer={id:wake,pending:pending>=0?pending:null,
        pastRequestedDelay:pending>=0&&finite(delay)&&delay>=0?pending-delay:null};
      main('fps.timer.pending',start,at,{track:'scheduler',after:[request],execution:false,evidence:'Timer armed until callback entry, not evidenced idle CPU.'});
      main('fps.timer.wake',at,at,{id:wake,after:[request]});
      try{return Reflect.apply(cb,this,args);}finally{
        if(enabled&&epoch===sink.captureEpoch)main('fps.timer.callback',at,sink.now(),{partition:'outside',execution:true,after:[wake]});
        lastTimer=null;
      }
    },delay);
    main('fps.timer.request',start,sink.now(),{id:request,partition:sink.frameId===null?'outside':'frame',evidence:'Requested delay '+delay+' ms; not a display deadline.'});return handle;
  };
  if(typeof env.clearTimeout==='function')view.clearTimeout=id=>{
    if(!enabled)return env.clearTimeout(id);
    const a=sink.now(),ret=env.clearTimeout(id);main('fps.timer.cancel',a,sink.now(),{partition:sink.frameId===null?'outside':'frame'});return ret;
  };
  const recordRafPending=(request,at)=>{
    if(!finite(request.at)||!finite(at)||request.at>at)return null;
    return main('raf.pending',request.at,at,{track:'scheduler',execution:false,after:request.id?[request.id]:[],
      evidence:'Request accepted to entry of the actual rAF callback; browser scheduling and display waits are not separable.'});
  };
  // rAF owns the request even if FrameAhead has already drawn, or game work
  // will run later in a posted task. Neither can consume a different request.
  wrap('_deliver',fn=>function(stamp,generation){
    if(!enabled||generation!==this.generation||!this.running||!this.owner.active||this.disposed)return fn.apply(this,arguments);
    const receipt={at:sink.now(),epoch:sink.captureEpoch,generation,stamp,request:takeRafRequest()};
    delivery=delivering=receipt;
    try{return fn.apply(this,arguments);}finally{
      if(delivering===receipt)delivering=null;
      if(delivery===receipt){
        const posted=this._posted;
        if(!posted||posted.generation!==generation||posted.now!==stamp){
          delivery=null;
          if(enabled&&receipt.epoch===sink.captureEpoch){
            const wait=recordRafPending(receipt.request,receipt.at);
            main('raf.arrival-without-game-frame',receipt.at,receipt.at,
              {track:'scheduler',execution:false,after:wait?[wait]:[],
               evidence:'Browser rAF entered without a game callback; this may be a covered FrameAhead slot, not a display presentation.'});
          }
        }
      }
    }
  });
  wrap('_callback',fn=>function(stamp,generation,early=false){
    if(!enabled||generation!==this.generation||!this.running||!this.owner.active||this.disposed)return fn.apply(this,arguments);
    const matched=!early&&delivery?.epoch===sink.captureEpoch&&delivery.generation===generation&&delivery.stamp===stamp?delivery:null;
    if(matched)delivery=null;
    const request=matched?.request,rafEntry=matched?.at??null;
    const hidden=env.document?.hidden,focused=this.owner.focused;
    const posted=finite(rafEntry)&&delivering!==matched;
    const path=early?'frame-ahead-timer':posted?(request?.timer?'fps-timer-posted-frame':'raf-posted-frame'):
      finite(rafEntry)?(request?.timer?'fps-timer':'direct-raf'):'not-recorded';
    const token=sink.beginFrame(early?null:stamp,request?.id??null,'platform',{
      requestedAt:request?.at??null,browserRafEntry:rafEntry,timer:request?.timer??null,path,
      visible:typeof hidden==='boolean'?!hidden:null,focused:typeof focused==='boolean'?focused:null});
    if(token&&matched&&finite(rafEntry)&&rafEntry<=token.start){
      const wait=recordRafPending(matched.request,rafEntry);
      if(posted)main('raf.posted-frame.pending',rafEntry,token.start,{track:'scheduler',execution:false,after:wait?[wait]:[],
        evidence:'Actual rAF entry to posted game callback. May include browser work, task delivery, or other work; no physical presentation timing.'});
    }
    try{return fn.apply(this,arguments);}finally{sink.endFrame(token);}
  });
  wrap('_scheduleNext',fn=>function(time){
    if(!enabled)return fn.apply(this,arguments);
    const old=this.nextDeadline,priorInterval=this.frameInterval,start=sink.now(),epoch=sink.captureEpoch;
    try{return fn.apply(this,arguments);}finally{
      const end=sink.now(),rate=this.frameInterval;
      if(enabled&&epoch===sink.captureEpoch){
        main('fps.scheduleNext',start,end,{partition:'frame',evidence:rate>0?'intervalMs='+rate+' nextDeadline='+this.nextDeadline:'display-driven, no application timer cap'});
        if(rate>0&&rate===priorInterval&&finite(old)&&finite(this.nextDeadline)&&this.nextDeadline-old>rate*1.5){
          const count=Math.max(1,Math.round((this.nextDeadline-old)/rate)-1);
          main('fps.deadlinesAdvanced',end,end,{evidence:'Estimated elapsed slots='+count+' from previous and next deadlines, not confirmed scanouts.',basis:'estimated'});
        }
      }
    }
  });
  wrap('reset',fn=>function(reason){
    if(!enabled)return fn.apply(this,arguments);
    const a=sink.now();try{return fn.apply(this,arguments);}finally{
      main('scheduler.discontinuity',a,sink.now(),{partition:sink.frameId===null?'outside':'frame',evidence:String(reason)});
      queued=null;requestedAt=null;lastTimer=rafTimer=null;rafHandle=null;
      delivery=delivering=null;requestEpoch=null;sink.discontinuity();
    }
  });
  driver.env=view;
  sink.capability('raf.driver',{status:'measured',scope:'attachment',reason:'Owned rAF registration, browser entry, FrameAhead timer/game callback, posted frame delay, cancellation and FPS timer.'});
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
