// Optional debug-only Worker gateway. Never infer engine clone, residence,
// scheduler or allocation time from message delivery. All times are wall ms.
const finite = Number.isFinite;
const stampOk = n => finite(n) && n >= 0;
const MAX_AGE_MS = 15_000, MAX_ERROR_MS = 8, TIMER_PAD_MS = 1;
const validRange = (a,b) => stampOk(a) && stampOk(b) && b >= a;
const n = x => Number.isSafeInteger(x) && x >= 0 ? x : 0;
let serial = 0;

// offset maps worker's performance.now() to the window's performance.now().
// Positive elapsed time in both directions constrains offset even when traffic
// is asymmetric. NTP midpoint is a point estimate, not a measured latency.
export function workerClockAnchor(t0, t1, w0, w1, originMain, originWorker) {
  if (!validRange(t0,t1) || t0===t1 || !validRange(w0,w1) ||
      !stampOk(originMain) || !stampOk(originWorker)) return null;
  const base = originWorker-originMain;
  const lower = (t0-w0)-TIMER_PAD_MS, upper = (t1-w1)+TIMER_PAD_MS;
  if (upper < lower || upper-lower > 2*MAX_ERROR_MS ||
      base < lower-TIMER_PAD_MS || base > upper+TIMER_PAD_MS) return null;
  return {lower,upper,at:t1,base};
}
export function workerClockFit(anchors, at) {
  const rows=anchors.filter(a=>a && validRange(a.at,at) && at-a.at<=MAX_AGE_MS);
  if (rows.length<2 || rows.some(a=>a.base!==rows[0].base)) return null;
  const lower=Math.max(...rows.map(a=>a.lower)),upper=Math.min(...rows.map(a=>a.upper));
  if (upper<lower) return null;
  return {lower,upper,offsetMs:(upper+lower)/2,errorMs:Math.max(TIMER_PAD_MS,(upper-lower)/2),
    method:'repeat-ping-ack-bounds-conditional-timer-precision',samples:rows.length};
}
function classifiedTransfer(buffers) {
  let arrayBuffers=0,sharedSeen=0,bytes=0;
  for (const b of buffers) {
    // Brand check across the Worker/window boundary without using instanceof.
    const kind=Object.prototype.toString.call(b);
    if (kind==='[object ArrayBuffer]'){arrayBuffers++;bytes+=n(b.byteLength);}
    else if (kind==='[object SharedArrayBuffer]') sharedSeen++;
  }
  return [arrayBuffers,bytes,sharedSeen];
}
const optionalKinds = ['wave-image','native-source','service-cache','audio-render','audio-grain','audio-reverb','audio-charge','audio-clock','native-texture-ktx2'];
const asyncWorker = new Set(['native-source','service-cache']);
const outcomes = new Set(['ok','invalid-reply','cancelled','timeout','worker-error','send-failed','not-started']);
export function reportWorkerCapabilities(sink, env=globalThis) {
  sink.capability('worker:match',{status:'not-sampled',reason:'requires eligible offline native turf; comparison mode still runs main simulation'});
  for(const kind of optionalKinds) sink.capability('worker:'+kind,{status:'not-sampled',reason:
    'owned, naturally triggered requests only; work before debug activation is not recoverable'});
  sink.capability('worker:ktx2-service',{status:'unavailable',reason:'pinned Three.js pool only exposes dispatch and reply; decode/queue timing and GPU upload are distinct and not observable inside vendor Worker'});
  sink.capability('worker:service-background',{status:'unavailable',reason:'cache-status probes only; cache fetch/install/activation cannot be attributed to this page clock'});
  sink.capability('worker:engine-delivery-breakdown',{status:'unavailable',reason:'structured clone, scheduling, transport and browser allocation are not separately exposed'});
  sink.capability('worker:shared-memory',{status:'not-sampled',reason:
    typeof env.SharedArrayBuffer==='function' && env.crossOriginIsolated===true
      ? 'isolated realm supports SAB; match protocol uses transferred ArrayBuffers instead'
      : 'SAB unavailable or not cross-origin isolated; not a match-worker admission requirement'});
  const counts = new Map();let countedEpoch=sink.captureEpoch;
  sink.ownedWorker = kind => {
    if (!optionalKinds.includes(kind))return null;
    if(sink.captureEpoch!==countedEpoch){counts.clear();countedEpoch=sink.captureEpoch;}
    const index=(counts.get(kind)||0)+1;counts.set(kind,index);
    if ((kind==='audio-render'||kind==='audio-charge'||kind==='native-texture-ktx2') && (index-1)%16!==0)return null;
    const capture=sink.captureEpoch, task=sink.nextId('own'), started=sink.now();
    let sent=null, replies=0, finished=false;
    const live=()=>!finished&&sink.captureEpoch===capture&&env.__inkwaveDebugTimeline===sink;
    const record=(phase,domain,a,b,details,execution=false)=>{
      if(!validRange(a,b))return;
      sink.record({id:task+':'+phase+':'+replies,track:'worker:'+kind,kind:'owned-worker-'+phase,domain,taskId:task,
        clock:domain==='main'?'main':null,start:domain==='main'?a:null,end:domain==='main'?b:null,
        durationMs:b-a,basis:'measured',execution,evidence:details});
    };
    return {
      sent(packet,transferBytes=0) {
        if(!live())return;
        if(packet)packet._iwProbe=1;
        sent=sink.now();
        record('request-admission','main',started,sent,'existing request; transferred input capacity bytes='+n(transferBytes));
      },
      reply(data,transferBytes=0,outcome='ok',done=true){
        if(!live()||sent===null||replies>=16)return;
        replies++;
        const ms=data?._iwWorkerMs;
        record('request-to-handler','main',sent,sink.now(),'inclusive network/queue/transfer, not main occupancy; transferred output capacity bytes='+(transferBytes===null?'not exposed':n(transferBytes)));
        if(stampOk(ms)&&ms<=180000)record('handler-to-reply','worker',0,ms,
          asyncWorker.has(kind)?'Worker-local wall; includes async IO, not exclusive CPU':'Worker-local wall; not aligned to main clock',!asyncWorker.has(kind));
        if(stampOk(data?._iwConvertMs)&&kind==='native-source')
          record('stage-convert','worker',0,data._iwConvertMs,'synchronous conversion; no cross-realm placement',true);
        if(stampOk(data?._iwPackMs)&&kind==='native-source')
          record('stage-pack','worker',0,data._iwPackMs,'synchronous packing; no cross-realm placement',true);
        sink.capability('worker:'+kind,{status:'measured',reason:stampOk(ms)
          ?'existing request/receipt and local pre-reply span observed':'existing request/receipt only; no Worker clock returned'});
        if(done){finished=true;record('settled','main',sent,sink.now(),outcomes.has(outcome)?outcome:'invalid-reply');}
      },
      finish(outcome){
        if(!live())return;
        finished=true;
        record('settled','main',sent??started,sink.now(),outcomes.has(outcome)?outcome:'invalid-reply');
        sink.capability('worker:'+kind,{status:'measured',reason:'actual request lifecycle outcome, no successful Worker duration reported'});
      }
    };
  };
}
export function createMatchWorkerTimeline(sink, {now=()=>performance.now(),
  timeOrigin=globalThis.performance?.timeOrigin, stride=16}={}) {
  const prefix='mw'+(++serial), track='worker:match';
  const pending=new Map(), anchors=[], epoch=sink.captureEpoch;
  let ping=null, sentPings=0, accepted=0, life=0, nextPing=0, droppedNoteAt=-Infinity, stopped=false;
  const live=()=>!stopped&&sink.captureEpoch===epoch;
  const callerWork = new Set(['admit','clone','send','data','present','ack']);
  const record=(sample,id,kind,start,end,domain,clock,after,basis,evidence,uncertaintyMs,frame)=>{
    if (!live() || !validRange(start,end)) return;
    const mainWork=callerWork.has(id);
    sink.record({id:sample+':'+id,track:mainWork?'main':track,kind,start,end,domain,clock,basis,
      ...(frame?.id!=null?{frameId:frame.id,parentId:frame.parent}:{}),
      ...(after?{after:(Array.isArray(after)?after:[after]).map(parent=>sample+':'+parent)}:{}),
      ...(uncertaintyMs!=null?{uncertaintyMs}:{}),
      ...(evidence?{evidence}:{}),taskId:sample,
      execution:mainWork || domain==='worker',
      partition:mainWork?(frame?.id!=null?'frame':'outside'):
        kind.includes('delivery')||id==='mailbox'||id==='rtt'?'wait':'outside'});
  };
  function calibrate(post) {
    if (!live() || !stampOk(timeOrigin) || !accepted || !post) return;
    // No timer/wakeups, one inflight ping. Retry only on sampled dispatch;
    // rapidly acquire repeat anchors, and then re-anchor every few seconds.
    const t=now();
    if (t<nextPing || (ping && t-ping.at<2000)) return;
    const id=prefix+'c'+(++sentPings);
    ping={id,at:t};nextPing=t+(anchors.length<2?200:3500);
    try{post({type:'debug-match-clock',id});}
    catch{ping=null;}
  }
  return {
    now,
    wants(nextId){return live() && nextId%stride===0;},
    get awaiting(){return live()&&(pending.size!==0 || ping!==null);},
    currentFrame() { return sink.frameId==null?null:{id:sink.frameId,parent:sink.frameSpanId}; },
    lifecycle(stage) {
      if(!live() || !['construct','boot','init-posted','ready','fallback','error','closed'].includes(stage))return;
      const t=now();
      record(prefix+'l'+(++life),'state','worker-lifecycle',t,t,'main','main',null,'measured',stage);
    },
    debt(seconds, outstanding) {
      if(!live() || !finite(seconds) || seconds<=0)return;
      const t=now();
      if(t-droppedNoteAt<500)return;droppedNoteAt=t;
      record(prefix+'d'+t,'discard','worker-discarded-debt',t,t,'main','main',null,'measured',
        'latestDiscardMs='+Math.round(seconds*1000)+'; outstandingTicks='+n(outstanding));
    },
    dispatch(message,buffers,timing,post,clockPost) {
      if(!live() || !timing)return post();
      const id=message.frames?.at(-1)?.id ?? message.id, first=message.frames?.[0]?.id ?? id;
      const sample=prefix+'s'+id;
      message.timelineTag=sample;
      const bytes=classifiedTransfer(buffers);
      const send=now();
      const row={sample,id,first,send,afterSend:send,timing,bytes,postFrame:this.currentFrame()};
      if(pending.size===8) pending.delete(pending.keys().next().value);
      pending.set(sample,row);
      try{return post();}
      finally{row.afterSend=now();calibrate(clockPost);}
    },
    clockReply(data,arrival) {
      if(!live() || !ping || !stampOk(arrival) || data.id!==ping.id)return;
      const anchor=workerClockAnchor(ping.at,arrival,data.rx,data.tx,timeOrigin,data.origin);
      ping=null;
      if(!anchor)return;
      while(anchors.length && (arrival-anchors[0].at>MAX_AGE_MS || anchors.length>=6)) anchors.shift();
      if(anchors.some(a=>a.base!==anchor.base || a.upper<anchor.lower || a.lower>anchor.upper))
        anchors.length=0; // a discontinuity needs two fresh anchors
      anchors.push(anchor);
    },
    receive(data,arrive,accessEnd) {
      if(!live() || !validRange(arrive,accessEnd))return null;
      const w=data?.workerTimeline,row=w && pending.get(w.token);
      if(!row)return null;
      pending.delete(w.token);
      if(data.id!==row.id || (data.first??data.id)!==row.first || !validRange(row.send,arrive) ||
        !validRange(w.enter,w.stepped) || !validRange(w.stepped,w.post))return null;
      accepted++;
      const {sample,send,afterSend,timing,bytes}=row;

      const candidate=workerClockFit(anchors,arrive);
      // A timing shift larger than the calibrated bound is not a valid
      // negative latency: keep local timings and drop the cross-clock edges.
      const comparable=candidate && anchors.at(-1)?.base===w.origin-timeOrigin;
      const lower=comparable?Math.max(candidate.lower,send-w.enter):Infinity;
      const upper=comparable?Math.min(candidate.upper,arrive-w.post):-Infinity;
      const c=upper>=lower ? {offsetMs:(lower+upper)/2,errorMs:Math.max(TIMER_PAD_MS,(upper-lower)/2),
        method:candidate.method,samples:candidate.samples}:null;
      // The sink snapshots the calibration on record, so updating the same
      // key never remaps prior spans or consumes one clock slot per sample.
      const clock=prefix+(c?':realm':':unaligned');
      if(c)sink.clock(clock,c);
      sink.capability('worker:match',{status:'measured',reason:'sampled authoritative or comparison message envelopes'});
      sink.capability('worker:match-clock',c?{status:'estimated',reason:'repeat ping bounds conditional on exposed timer precision; no direction guaranteed inside uncertainty'}:
        {status:'not-sampled',reason:'repeat alignment missing/stale/contradictory; Worker service still measured locally'});
      const context='packets='+row.first+'..'+row.id+'; ticks='+n(data.count);
      record(sample,'admit','worker-main-admission',timing.begin,timing.queued,'main','main',null,'measured',context,null,timing.frame);
      if(validRange(timing.cloneStart,timing.cloneEnd))
        record(sample,'clone','worker-mailbox-js-clone',timing.cloneStart,timing.cloneEnd,'main','main','admit','measured',null,null,timing.frame);
      record(sample,'mailbox','worker-mailbox-wait',timing.cloneEnd??timing.queued,send,'main','main',
        timing.cloneEnd!=null?'clone':'admit','measured');
      record(sample,'post-entry','worker-main-dispatch-entry',send,send,'main','main','mailbox','measured','authoritative input enters postMessage');
      record(sample,'send','worker-main-post-api',send,afterSend,'main','main','post-entry','measured',
        'transferBuffers='+bytes[0]+'; transferCapacityBytes='+bytes[1]+'; sharedBuffersInList='+bytes[2],null,row.postFrame);
      record(sample,'rtt','worker-round-trip',send,arrive,'main','main','mailbox','measured','inclusive, not additive');
      const out=c && validRange(send,w.enter+c.offsetMs), inbound=c && validRange(w.post+c.offsetMs,arrive);
      if(out)record(sample,'out','worker-outbound-delivery',send,w.enter+c.offsetMs,'main','main','mailbox','estimated',
        'includes post/API, transport, scheduling and browser data access',c.errorMs);
      record(sample,'sim','worker-simulate',w.enter,w.stepped,'worker',clock,out?['post-entry','out']:'post-entry','measured',context);
      const back=classifiedTransfer([data.cells?.buffer,data.atlas?.buffer].filter(Boolean));
      record(sample,'pack','worker-pack-reply',w.stepped,w.post,'worker',clock,'sim','measured',
        'transferBuffers='+back[0]+'; transferCapacityBytes='+back[1]+'; paintViewBytes='+
        (n(data.cells?.byteLength)+n(data.atlas?.byteLength))+'; clonedDeadlineViewBytes='+n(data.deadline?.cells?.byteLength)+'; finalReplacementBytes='+n(w.replacementBytes));
      if(inbound)record(sample,'in','worker-inbound-delivery',w.post+c.offsetMs,arrive,'main','main','pack','estimated',
        'pre-post to handler: includes Worker post, transport and main scheduling',c.errorMs);
      record(sample,'data','worker-main-event-data-api',arrive,accessEnd,'main','main',inbound?['pack','in']:'pack','measured','getter only');
      return {sample,accessEnd};
    },
    ack(row,start,end) {
      if(!row)return;
      record(row.sample,'ack','worker-mailbox-local-ack',start,end,'main','main',
        row.presented?'present':'data','measured','local receipt/recycle; includes any dispatch pumped synchronously');
    },
    present(row,start,end) {
      if(!row)return;
      record(row.sample,'present','worker-main-apply',start,end,'main','main','data','measured','inclusive view apply/smoothing');
      row.presented=true;
    },
    close(){stopped=true;pending.clear();anchors.length=0;ping=null;}
  };
}
