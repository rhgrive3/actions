// Runs inside a new, same-origin, disposable offline game frame; never invoked from normal matches.
import {scaleFor,seededCall,tickSeed,stats,ackBarrier} from './profile-lab-contract.mjs';
import {watchProfileArm,releaseProfileArm,profileRendererLost} from './profile-lab-lifecycle.mjs';
const now=()=>performance.now(), delay=ms=>new Promise(r=>setTimeout(r,ms));
function fail(s){throw new Error(s);}
function check(ok,s){if(!ok)fail(s);}
const safeId=x=>typeof x==='string'&&/^[a-z0-9_.:-]{1,120}$/i.test(x)?x:null;
const workerStates=new Set(['loading','verifying','running','closed','fallback','error']);
const workerFailureStages=new Set(['admission','owner-import','construct','wait-boot','send-init','wait-ready','accept-ready','active']);
const workerFailureReasons=new Set(['api-unavailable','import-failed','exception','startup-timeout','worker-error-event',
  'message-decode','worker-reported-error','offline-setup-unconfirmed','reply-timeout','aim-backlog-limit','verify-backlog']);
const workerState=s=>workerStates.has(s?.state)?s.state:null;
const workerFailure=s=>s?.state==='fallback'||s?.state==='error' ? {
  stage:workerFailureStages.has(s.failureStage)?s.failureStage:null,
  reason:workerFailureReasons.has(s.failureReason)?s.failureReason:null,
}:null;
const localOnly=G=>!G.netm&&(!G.net||G.net.state==='offline')&&!G.match?.net;
const vec=v=>v?[v.x,v.y,v.z].filter(x=>x!==undefined):null;
const dateBudget=ms=>now()+ms;
async function until(check,ms,label) {
  const deadline=dateBudget(ms);
  for(;;) {
    const v=check();if(v)return v;
    if(document.hidden)fail('page-hidden');
    if(now()>deadline)fail(label);
    await delay(12);
  }
}
const tag=v=>typeof v==='number'?!Number.isFinite(v)?'nonfinite':v:v??null;
// Yield full-grid hashing only at setup and end, NEVER within an observed frame or while the owner is running.
async function digest(data) {
  check(!!globalThis.crypto?.subtle,'secure-digest-unavailable');
  const h=await crypto.subtle.digest('SHA-256',data);
  return Array.from(new Uint8Array(h),x=>x.toString(16).padStart(2,'0')).join('');
}
const jsonHash=value=>digest(new TextEncoder().encode(JSON.stringify(value,(_,v)=>tag(v))));
const relevant=G=>({
  phase:G.match.state,time:G.match.time,counts:[...G.paint.counts],
  actors:G.match.actors.map(a=>[a.weaponId,a.team,...(vec(a.pos)||[]),...(vec(a.vel)||[]),a.hp,a.ink,a.alive,a.form,
    a.grounded,a.stats?.turf,a.bot?.mode,a.yaw,a.aimPitch]),
  shots:G.projectiles.list.map(s=>[s.wid,s.team,s.damage,vec(s.pos),vec(s.vel)]),
  events:G.match.events.map(e=>[e.t,G.match.actors.indexOf(e.victim),G.match.actors.indexOf(e.attacker),e.cause])});
async function snapshot(G,cap) {
  const grid=G.paint.grid;
  check(ArrayBuffer.isView(grid),'paint-grid-unavailable');
  const ownership=await digest(grid);
  cap();
  return await jsonHash([ownership,relevant(G)]);
}
function detect(G,g,p,arm) {
  const R=g.R,r=R.renderer,m=G.match;
  const state=g.matchWorkerStats?.state;
  const owner=!!m._simulationOwner && state==='running' ? true : (!m._simulationOwner&&!g.matchWorkerStats ? false : null);
  const d=R.dynScale;
  const density=Number.isFinite(d)?d===1?'high':Math.abs(d-(R.mobile?.touch ? .6 : .75))<.015?'low':'other':null;
  return {stage:safeId(g.mapDef?.id),layout:safeId(G.level?.layout?.id||G.level?.manifest?.id||g.layoutId),
    weapon:safeId(m.local?.weaponId||m.local?.weapon?.id),mode:safeId(m.mode),difficulty:safeId(m.opts?.difficulty),
    bots:m.actors.filter(a=>!!a.bot).length,teams:m.actors.map(a=>a.team),roster:m.actors.map(a=>a.weaponId),
    settings:Object.fromEntries(['sensitivity','padSensitivity','invertY','fov','cameraShake','aimAssist','aimAssistMouse','colorblind','minimap','gyro','touchSens','master','music','sfx'].filter(k=>['boolean','number'].includes(typeof g.settings?.[k])).map(k=>[k,g.settings[k]])),
    viewport:[R._w,R._h],quality:safeId(g.settings?.quality),frameRate:g.settings?.frameRate??null,
    pixelRatio:r.getPixelRatio?.()??null,drawingBuffer:[r.domElement.width,r.domElement.height],resolution:density,
    shadows:typeof r.shadowMap?.enabled==='boolean'?r.shadowMap.enabled:null,
    bloom:typeof R.bloom?.enabled==='boolean'?R.bloom.enabled:R.q?.bloom===false?false:null,
    worker:owner,profiler:!!(g._rangeFrameProbe&&g.platform?.profilerEnabled),
    dt:1/60,seed:g._iwABFixture?.seed??null,script:p.script,warm:p.warm,frames:p.frames,
    stageData:G.level.native?'native':'procedural',device:{touch:!!g.mobile?.touch,dpr:window.devicePixelRatio},
    palette:[...G.teamHex||[]],cachePolicy:'separate realms; same unpurged browser cache; cold/warm physical state unknown'};
}
export async function runArm(p,tag,onPhase=()=>{},initializePresentation=null,signal) {
  check(window.parent!==window && new URLSearchParams(location.search).get('offlineProfileLab')==='1','not-isolated-diagnostic');
  const lifetime=watchProfileArm(document,signal), owned={};
  let phase='boot', samples=0, result;
  const progress=s=>{lifetime.check();phase=s;onPhase(s);};
  const saveCount=n=>{samples=n;};
  try {
    lifetime.check();
    result=await lifetime.race(runProtected(p,tag,progress,initializePresentation,lifetime,owned,saveCount));
    lifetime.check();
    // Covers a lost context whose canvas event has not been delivered yet.
    const g=owned.game;
    if(profileRendererLost(g,g?.R?.renderer))lifetime.rendererLost();
    lifetime.check();
  } catch(error) {
    const g=owned.game, r=g?.R?.renderer??owned.renderer, canvas=r?.domElement, stats=g?.matchWorkerStats;
    result={status:'unavailable',reason:String(error?.message||error).slice(0,180),failure:{
      arm:tag,phase,observedBy:lifetime.observedBy,requestedStage:safeId(p.stage),stage:safeId(g?.mapDef?.id),quality:safeId(g?.settings?.quality),
      capturedFrames:samples,tick:Number.isSafeInteger(g?.s3Clock?.ticks)?g.s3Clock.ticks:null,
      drawingBuffer:canvas?[canvas.width,canvas.height]:null, textures:r?.info?.memory?.textures??null,
      geometries:r?.info?.memory?.geometries??null, worker:workerState(stats), workerFailure:workerFailure(stats),
    }};
  } finally {
    lifetime.close(); // deliberate context release is not a lost benchmark
    const cleanup=releaseProfileArm(owned,id=>cancelAnimationFrame(id));
    if(result)result.cleanup=cleanup;
  }
  return result;
}
async function runProtected(p,tag,onPhase,initializePresentation,lifetime,owned,saveCount) {
  const arm=p.arms[tag],g=await until(()=>{
    lifetime.check();
    const world=globalThis.__G, game=world?.game, renderer=game?.R?.renderer??world?.renderer;
    // The initial renderer exists before debug controls; a loss may already have happened.
    if(world&&localOnly(world)&&profileRendererLost(game,renderer)){
      owned.game=game;owned.renderer=renderer;lifetime.rendererLost();lifetime.check();
    }
    return game?.debug&&game;
  },120000,'boot-timeout');
  lifetime.check();
  const G=__G;
  check(localOnly(G)&&G.mode==='menu','offline-menu-required');
  owned.game=g;
  const cap=()=>{
    if(g.R?._contextLost||g.platform?.rendererLost)lifetime.rendererLost();
    lifetime.check();check(!document.hidden,'page-hidden');check(localOnly(G),'online-not-supported');
  };
  cap();check(!g.input?.pad?.connected,'physical-controller-present');
  onPhase('setup');
  const canonical=new URL(document.baseURI).pathname.match(/\/_versions\/([a-f\d]{64})\//)?.[1];
  check(!!canonical,'immutable-build-revision-unavailable');
  const opts={...g.settings,debugMode:arm.profiler};
  if(arm.shadows!=='device')opts.shadows=arm.shadows;
  if(arm.bloom!=='device')opts.bloom=arm.bloom;
  g.debug.freeze();
  g.platform.driver?.stop?.(); // Drop this frame at the end; no change to normal page's rAF.
  g.settings=opts;G.settings=opts;
  g.R.applySettings?.(opts);g.R.setDynamicScale(scaleFor(arm));
  g.platform.profilerUrlOptIn=arm.profiler;g.platform.syncProfiler();
  if(arm.profiler){
    const probe=await until(()=>{cap();return g._rangeFrameProbe;},15000,'profiler-not-installed');
    cap();const ready=await probe.ready;cap();
    check(!!ready,'profiler-load-failed');
  }
  cap();
  g.profile={...g.profile,weapon:p.weapon};
  const seed=p.seed;
  let barrier=null;
  const fixture=g._iwABFixture={seed,setup:fn=>seededCall(Math,tickSeed(seed,-1),fn),
    bindWorker(w,stats){barrier?.dispose();owned.worker=w;owned.workerStats=stats;
      barrier=owned.barrier=ackBarrier(w,stats);}};
  const pick=g._pickPalette;
  if(typeof pick==='function') g._pickPalette=function(...args){return seededCall(Math,seed,()=>pick.apply(this,args));};
  onPhase('start');
  // Dedicated game clock: no real match is touched. Normal preparation/quality/compilation runs before any sampled frame.
  G.time=0;if(g.s3Clock)g.s3Clock.ticks=0;
  await g.startMatch({mapId:p.stage,mode:p.mode,difficulty:p.difficulty,duration:180});
  cap();check(G.match?.state==='intro','initial-intro-not-observed');
  check(typeof fixture.setupObserved==='boolean' && fixture.setupObserved,'seeded-setup-not-observed');
  const m=G.match,input=g.input,mobile=input.mobile;
  const worker=()=>g.matchWorkerStats;
  // A missing ACK observer can be a consequence of a failed startup, not its cause.
  check(detect(G,g,p,arm).worker===arm.worker,'worker-not-admitted:'+(workerFailure(worker())?.reason??workerState(worker())??'main'));
  if(arm.worker)check(!!barrier,'worker-ack-observer-unavailable');
  check(!mobile?.gyro?.enabled,'physical-gyro-active');
  // Normal simulation, render, profiler and recording call chain; only the scheduler and dynamic density are controlled in this disposable fixture.
  check(typeof g.platform?.driver?.frame==='function','production-frame-driver-unavailable');
  g.frozen=false;
  g._dynRes=()=>{}; // explicitly selected density is rechecked on every measured frame
  g.platform.driver.stop();
  // Reset only this discarded game's visual PRNG, not the user's game or device RNG.
  if(initializePresentation && !initializePresentation(g,p.seed))fail('presentation-seed-not-applied');
  g._iwDebugTimeline?.capability?.('offline-ab.cadence',{status:'measured',reason:'Real rAF callback, fixed one-step dt. Outside-callback ACK; not free-running FPS or VSync.'});
  let tick=0,lastStart=null;const tbase=now();
  const frame=async (fire,measured)=>{
    cap();check(!m.paused&&G.match===m,'match-changed-or-paused');
    check(!(input.keys?.size||input.pad?.connected||mobile?.moveX||mobile?.moveY||input.mouse?.right||input.mouse?.dx||input.mouse?.dy),'external-input');
    g.debug.fire(fire);
    const block=await new Promise((resolve,reject)=>{owned.raf=requestAnimationFrame(stamp=>{
      owned.raf=null;
      try{cap();}catch(error){reject(error);return;}
      // Include only synchronous callback work. ACK/message scheduling is outside this scope.
      const at=now(),timeline=g._iwDebugTimeline,token=timeline?.beginFrame(stamp,null,'offline-ab-fixture');
      let c0;const sentBefore=worker()?.sent??null;
      try{cap();c0=g.s3Clock?.ticks??0;
        seededCall(Math,tickSeed(p.seed,c0),()=>g.platform.driver.frame(1/60,1/60,tbase+(tick+1)*1000/60));
      }catch(error){reject(error);return;}
      finally{if(token)timeline.endFrame(token);}
      const end=now();resolve({at,body:end-at,c0,ts:at,end,sentBefore});
    });});
    cap();
    const {at,body,c0,ts}=block;
    let completed=block.end;
    if(arm.worker){const w=worker();check(w?.state==='running'&&w.sent===block.sentBefore+1,'worker-one-packet-per-step-required');
      completed=(await barrier.wait(w.sent)).at;
      cap();
    }
    const c1=g.s3Clock?.ticks;
    check(c1-c0===1,'not-one-authoritative-tick');
    let gap=lastStart===null?null:ts-lastStart;lastStart=ts;tick++;
    if(measured)return {frameBodyMs:body,fixtureCompletionMs:completed-at,frameIssueGapMs:gap,fixtureOutsideMs:null};
  };
  onPhase('intro');for(let i=0;m.state==='intro'&&i<1200;i++)await frame(false,false);
  check(m.state==='playing','playing-boundary-not-reached');
  // GO may precede touchdown. Do not inadvertently compare 'launch' with 'shoot'.
  for(let i=0;m.local?.s3?.squidSpawn?.initial&&i<360;i++)await frame(false,false);
  check(!m.local?.s3?.squidSpawn?.initial,'spawn-did-not-settle');
  onPhase('warm');for(let i=0;i<p.warm;i++)await frame(false,false);
  check(m.state==='playing'&&m.local?.alive,'unstable-start-state');
  const initialState=await snapshot(G,cap);cap();
  const context={...detect(G,g,p,arm),revision:canonical,fire:arm.fire,initialState,
    initialCamera:[...G.camera.position.toArray(),...G.camera.quaternion.toArray(),g.rig.yaw,g.rig.pitch]};
  if(!context.roster.length||!context.palette.length)fail('empty-match-identity');
  const baseline=JSON.stringify(detect(G,g,p,arm));
  const samples=[],checkpoints=[],drifts=new Set(),startTick=g.s3Clock.ticks;
  let firedCommands=0, observedEligible=0,inkUseTicks=0,projectileTicks=0,priorInk=m.local.ink;lastStart=null;
  onPhase('measure');
  for(let i=0;i<p.frames;i++) {
    const r=await frame(arm.fire,true);cap();samples.push(r);saveCount(samples.length);
    const s=now();
    const observed=detect(G,g,p,arm);
    if(JSON.stringify(observed)!==baseline)for(const [key,v] of Object.entries(observed))if(JSON.stringify(v)!==JSON.stringify(context[key]))drifts.add(key);
    if(Number.isFinite(m.local.ink)&&m.local.ink<priorInk)inkUseTicks++;priorInk=m.local.ink;
    if(G.projectiles.list.some(shot=>shot.owner===m.local))projectileTicks++;
    if(m.local?.alive&&m.state==='playing'){observedEligible++;firedCommands+=Number(m.local.intent?.fire===true);}
    if((i+1)%30===0||i+1===p.frames)checkpoints.push(JSON.stringify(relevant(G)));
    r.fixtureOutsideMs=now()-s;
  }
  g.debug.fire(false);
  if(!observedEligible || arm.fire&&firedCommands===0 || !arm.fire&&firedCommands!==0)drifts.add('effective-fire-command');
  if(p.factor==='fire'&&arm.fire&&!inkUseTicks&&!projectileTicks)drifts.add('no-observed-local-firing-effect');
  onPhase('export');
  const checkpointDigests=await Promise.all(checkpoints.map(jsonHash));cap();
  const finalState=await snapshot(G,cap);cap();
  const result={status:'captured',context,startTick,finalTick:g.s3Clock.ticks,sampleCount:samples.length,drifts:[...drifts],
    commands:{script:p.script,from:startTick,to:g.s3Clock.ticks,fire:arm.fire,shotsHeldTicks:firedCommands,eligibleTicks:observedEligible,inkUseTicks,localProjectileVisibleTicks:projectileTicks},
    checkpoints:checkpointDigests,finalState,metrics:Object.fromEntries(Object.keys(samples[0]).map(k=>[k,stats(samples.map(s=>s[k]))])),
    limitations:['Fixture measures serialized one-input/one-step/one-ACK, not free-running Worker queue overlap.','Fixed-dt production callback; callback wall time includes profiler and CPU-side submission, not GPU completion or displayed FPS.','State digest covers actors, projectiles, match events, score and complete ownership grid; does not prove pixel equivalence or every private object.']};
  g._iwDebugTimeline?.setComparisonReader?.(()=>({schema:p.schema,factor:p.factor,arm:tag,context,metrics:result.metrics}));
  if(arm.profiler){try{result.profile=JSON.parse(g._rangeFrameProbe.report());}finally{g._iwDebugTimeline?.setComparisonReader?.(null);}}
  cap();return result;
}
