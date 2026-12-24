// Fixed scenarios are opt-in diagnostics, never normal match inputs.
export const CONTRACT = 'inkwave-matched-runs/1';
export const FACTORS = Object.freeze(['worker','fire','resolution','shadows','bloom','profiler']);
export const LIMITS = Object.freeze({warm:60, frames:180, maxFrames:600, maxPairs:4});
export const scaleFor = arm => arm.resolution==='low' ? .6 : 1;
export function rng(seed) {
  if (!Number.isInteger(seed) || seed<0 || seed>0xffffffff) throw Error('invalid-seed');
  let state = seed;
  return () => ((state = (Math.imul(state,1664525) + 1013904223)>>>0) / 4294967296);
}
// The callback must be synchronous. Never replace an entire browser's RNG while awaiting.
export function seededCall(math,seed,fn) {
  const old=math.random; math.random=rng(seed);
  try { return fn(); } finally {math.random=old;}
}
export const tickSeed = (seed,tick) => (seed ^ Math.imul(tick+1,0x9e3779b1))>>>0;
export function plan({factor,seed=1321,pairs=1,frames=LIMITS.frames,warm=LIMITS.warm,
  stage='inkblot',weapon='shooter'}={}) {
  if (!FACTORS.includes(factor)) throw Error('invalid-factor');
  if (![frames,warm,pairs].every(Number.isSafeInteger) || frames<20 || frames>LIMITS.maxFrames ||
    pairs<1 || pairs>LIMITS.maxPairs || warm<0 || warm>600) throw Error('invalid-window');
  rng(seed);
  if (![stage,weapon].every(x=>typeof x==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(x))) throw Error('invalid-loadout');
  const base={worker:false,fire:true,resolution:'high',shadows:false,bloom:false,profiler:true};
  // Only manipulate the declared setting. Non-shadow/bloom trials preserve the device's actual feature settings.
  base.shadows=base.bloom='device';
  const lo=factor==='resolution'?'low':false, hi=factor==='resolution'?'high':true;
  return {schema:CONTRACT,factor,seed,pairs,frames,warm,stage,weapon,script:'stationary-forward/v1',
    mode:'turf',difficulty:'normal',armOrder:Array.from({length:pairs},(_,i)=>i%2?['B','A']:['A','B']),
    arms:{A:{...base,[factor]:lo},B:{...base,[factor]:hi}}};
}
export function stats(values) {
  const a=values.filter(Number.isFinite).sort((x,y)=>x-y), n=a.length;
  if(!n)return {mean:null,p50:null,p95:null,p99:null,max:null,total:null,count:0,sampleCount:0};
  const total=a.reduce((x,y)=>x+y,0),q=f=>a[Math.ceil(f*n)-1];
  return {mean:total/n,p50:q(.5),p95:q(.95),p99:q(.99),max:a[n-1],count:n,sampleCount:n,total};
}
export const fields=['revision','stage','layout','weapon','mode','difficulty','bots','teams','roster','viewport','quality',
 'frameRate','pixelRatio','drawingBuffer','resolution','shadows','bloom','worker','profiler','fire',
 'seed','script','warm','frames','dt','initialState','initialCamera','settings','palette','cachePolicy','stageData','device'];
const allowed={resolution:['pixelRatio','drawingBuffer','resolution'],worker:['worker'],fire:['fire'],
 shadows:['shadows'],bloom:['bloom'],profiler:['profiler']};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const present=v=>v!==undefined && v!==null && !(typeof v==='number'&&!Number.isFinite(v)) && (!Array.isArray(v)||v.every(present));
export function compare(p,a,b) {
  const reasons=[];
  for(const [tag,r] of [['A',a],['B',b]]) {
    if(!r||r.status!=='captured') {reasons.push(tag+':'+(r?.reason||'missing-arm'));continue;}
    for(const k of fields) if(!present(r.context?.[k])) reasons.push(tag+':unobserved:'+k);
    const ctx=r.context||{}, expected=p.arms[tag];
    for(const k of ['worker','fire','profiler','shadows','bloom','resolution']) {
      if(expected[k]!=='device' && !same(expected[k],ctx[k])) reasons.push(tag+':requested-not-observed:'+k);
    }
    for(const k of ['seed','script','warm','frames','stage','weapon','mode','difficulty'])
      if(!same(p[k],ctx[k]))reasons.push(tag+':scenario-mismatch:'+k);
    if(!r.finalState)reasons.push(tag+':missing-final-state');
    if(!Array.isArray(r.checkpoints)||!r.checkpoints.length||r.checkpoints.some(x=>!x))reasons.push(tag+':missing-checkpoints');
    if(![r.startTick,r.finalTick].every(v=>Number.isSafeInteger(v)&&v>=0))reasons.push(tag+':invalid-absolute-tick');
    if(r.sampleCount!==p.frames || r.finalTick-r.startTick!==p.frames)reasons.push(tag+':sample-or-tick-count');
    if(r.drifts?.length) reasons.push(...r.drifts.map(k=>tag+':changed:'+k));
  }
  if(a?.status==='captured'&&b?.status==='captured'){
    for(const k of fields)if(!allowed[p.factor].includes(k)&&!same(a.context[k],b.context[k])) reasons.push('unmatched:'+k);
    // Derive RNG parity from the actual scheduler's absolute tick, even when fire changes future state.
    if(a.startTick!==b.startTick||a.finalTick!==b.finalTick)reasons.push('unmatched:absolute-ticks');
    if(same(a.context[p.factor],b.context[p.factor]))reasons.push('factor-not-varied');
    if(p.factor==='resolution'&&(same(a.context.drawingBuffer,b.context.drawingBuffer)||
       !(a.context.drawingBuffer?.every((v,i)=>v<b.context.drawingBuffer?.[i]))))reasons.push('drawing-buffer-did-not-scale');
    if(p.factor!=='fire'&&(!same(a.finalState,b.finalState)||!same(a.checkpoints,b.checkpoints)))reasons.push('game-state-diverged');
  }
  const valid=!reasons.length, delta={};
  for(const k of ['frameBodyMs','fixtureCompletionMs','frameIssueGapMs','fixtureOutsideMs']) {
    delta[k]={}; for(const q of ['mean','p50','p95','p99','max']) {
      const l=a?.metrics?.[k],r=b?.metrics?.[k];
      // The raw per-arm report still includes *descriptive* quantiles and their n.
      const min=q==='p99'?500:q==='p95'?100:1;
      delta[k][q]=valid&&l?.count>=min&&r?.count>=min&&Number.isFinite(l[q])&&Number.isFinite(r[q])?r[q]-l[q]:null;
    }
  }
  return {schema:CONTRACT,factor:p.factor,status:valid?'matched':'invalid',reasons,deltaBminusA:valid?delta:null,
    inference:'Paired fixed-step diagnostic, not unrestricted gameplay FPS. Quantiles are descriptive; no significance claim.',
    tailGate:{p95MinSamplesPerArm:100,p99MinSamplesPerArm:500},basis:'same-device, same ready phase; cold caches and thermal state not controlled'};
}

// One real message dispatch, no interval polling. Installed only in the discarded offline diagnostic realm.
// Owner registers this listener AFTER its normal onmessage, so the stamp is after the real present/ACK bookkeeping.
export function ackBarrier(worker,stats,{now=()=>performance.now(),timeoutMs=10000}={}) {
  let latest=null,pending=null,closed=false;
  const finish=(error,value)=>{const p=pending;if(!p)return;pending=null;clearTimeout(p.timer);if(error)p.reject(error);else p.resolve(value);};
  const bad=()=>finish(Error('worker-delivery-error'));
  const receive=e=>{
    if(closed)return;
    if(stats.state==='error'||stats.state==='fallback'||stats.state==='closed'){bad();return;}
    const id=e.data?.id;
    if(!Number.isSafeInteger(id)||id<=0||id!==stats.received||stats.state!=='running')return;
    latest={id,at:now()};
    if(pending&&id>=pending.id)finish(id===pending.id?null:Error('ack-skipped'),latest);
  };
  worker.addEventListener('message',receive);worker.addEventListener('error',bad);worker.addEventListener('messageerror',bad);
  return {wait(id){
    if(closed||stats.state!=='running'||!Number.isSafeInteger(id)||id<=0||pending)return Promise.reject(Error('invalid-ack-barrier'));
    if(latest?.id===id)return Promise.resolve(latest);
    if(latest&&latest.id>id)return Promise.reject(Error('ack-skipped'));
    return new Promise((resolve,reject)=>{pending={id,resolve,reject,timer:setTimeout(()=>finish(Error('ack-timeout')),timeoutMs)};});
  },dispose(){closed=true;worker.removeEventListener('message',receive);worker.removeEventListener('error',bad);worker.removeEventListener('messageerror',bad);finish(Error('ack-barrier-closed'));}};
}
