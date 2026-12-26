import { workerOwnerDeps } from './match-worker-vm-deps.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createWorkerAimSettingsDelta } from '../runtime/match-aim-settings.mjs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const ownerSource = read('../runtime/match-owner.mjs').replace(/^import [^;]+;/gm,'')
  .replaceAll('export function','function').replaceAll('export const','const')
  .replace('import.meta.url', '"https://example.invalid/match-owner.mjs"');
const clockSource = read('../runtime/clock.mjs').match(/export class FixedClock \{[\s\S]*?\n\}/)[0].replace('export ', '');
const STEP = 1/60;
const FixedClock = vm.runInNewContext(clockSource+'\nFixedClock',{STEP,runTickWithGameplayRandom:(fn,dt)=>fn(dt)});
function harness({ autoReady = true, initiallyHidden = false, boot = false } = {}) {
  let now=0, next=1, thread, disposer, terminatedAt, visualSettles=0, settled=[];
  let flowCurrent = true;
  const timers=new Map();
  const setTimeout = (f,delay) => { const id=next++; timers.set(id,{at:now+delay,f}); return id; };
  const clearTimeout = id => timers.delete(id);
  const elapse = ms => {
    const end=now+ms;
    for (;;) {
      const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if (!next || next[1].at>end) break;
      timers.delete(next[0]); now=next[1].at; next[1].f();
    }
    now=end;
  };
  const prepare = vm.runInNewContext(ownerSource+'\nprepare',{
    ...workerOwnerDeps,
    URL, createWorkerAimSettingsDelta, structuredClone, performance:{now:()=>now}, setTimeout,clearTimeout,
    console:{warn(){}}, Worker:class { constructor() {this.messages=[];thread=this;}
      terminate(){terminatedAt=now;} postMessage(data){this.messages.push(structuredClone(data));} },
    createMailbox:post=>({close(){},put(f){post({frames:[f]},[]);},complete(){}}),
    createSmoother:()=>({settle(){visualSettles++;},record(){},draw(){return 0;},extendPaused:n=>settled.push(n)}),
    forwardMap:()=>({queue:[],close(){},hasMenuTakeover:()=>false,takeMenuTakeover(){return false;}}),
    mirrorTargets:()=>()=>{}, paintBorders:()=>[], sampleInput:()=>({}),signalInput:()=>undefined,
    workerCustomRules:()=>null, fields:()=>({}),
    capturePadMotion(){}, cameraSample:()=>({}), present(){}, on(name,f){disposer=f;return()=>disposer=null;},
  });
  const match={local:{alive:true},state:'playing',time:123,paused:false,actors:[]}, clock=new FixedClock();
  const game={match,platform:{owner:{active:!initiallyHidden}},input:{endFrame(){},padPressed:new Set()},menus:{current:null,show(screen){this.current=screen;}},
    pause(){match.paused=true;this.menus.show('pause');}};
  match.opts={mode:'turf',duration:180};
  const G={match,time:0,settings:{},rig:{mode:'follow'},paint:{grid:new Uint8Array()},level:{faces:[]},nav:{}};
  const ready=prepare(game,G,match,{current:()=>flowCurrent},'1');
  const receive=data=>thread.onmessage({data});
  if (boot) receive({type:'boot'});
  if (autoReady) receive({type:'ready'});
  const reply=(extras={})=>{
    const packet=thread.messages.pop().frames.at(-1);
    receive({id:packet.id,count:packet.count,cells:new Uint8Array(),atlas:new Uint8Array(),...extras});
    return packet;
  };
  return {game,G,match,ready,clock,elapse,reply,receive,timers,retireFlow(){flowCurrent=false;},
    suspend(){game.platform.owner.active=false;match._simulationOwner?.suspendReplyWatch();},
    resume(){game.platform.owner.active=true;match._simulationOwner?.resumeReplyWatch();},
    get thread(){return thread;},get ended(){return terminatedAt;},
    get visualSettles(){return visualSettles;},get listener(){return disposer;},get stats(){return game.matchWorkerStats;},settled,
    step:(options={})=>match._simulationOwner.advance(game,STEP,options,clock),dispose:()=>disposer?.({match})};
}
test('Worker startup charges only foreground time over several hide/resume cycles', async()=>{
  const h=harness({autoReady:false,boot:true});
  assert.equal(h.thread.messages[0].type,'init');
  h.elapse(9000);
  const stale=[...h.timers.values()][0].f;
  h.suspend();
  h.elapse(120000); assert.equal(h.stats.state,'loading');
  h.resume(); stale();
  h.elapse(18000); h.suspend();
  h.elapse(80000); assert.equal(h.stats.state,'loading');
  h.resume(); h.resume();
  h.elapse(32999); assert.equal(h.stats.state,'loading');
  h.elapse(1); await h.ready;
  assert.equal(h.stats.state,'fallback');
  assert.equal(h.stats.failureStage,'wait-ready');
  assert.equal(h.stats.failureReason,'startup-timeout');
  assert.equal(h.timers.size,0);
});
test('Worker started while suspended cannot time out if the first foreground task precedes ready', async()=>{
  for(const readyFirst of [false,true]){
    const h=harness({autoReady:false,initiallyHidden:true});
    assert.equal(h.timers.size,0);
    h.elapse(120000);
    if(readyFirst) h.receive({type:'ready'});
    h.resume(); h.elapse(0);
    if(!readyFirst) h.receive({type:'ready'});
    await h.ready;
    assert.equal(h.stats.state,'running');
    assert.equal(h.ended,undefined);
    assert.equal(h.timers.size,0);
    h.dispose();
  }
});
test('Worker startup with no boot still genuinely times out after 60 active seconds', async()=>{
  const h=harness({autoReady:false}); h.elapse(59999);
  assert.equal(h.stats.state,'loading');
  h.elapse(1); await h.ready;
  assert.equal(h.ended,60000);
  assert.equal(h.stats.failureReason,'startup-timeout');
  assert.equal(h.stats.failureStage,'wait-boot');
});
test('a hidden cancelled startup or retired flow remains inert under old timer and ready callbacks', async()=>{
  for(const retire of ['context','flow']){
    const h=harness({autoReady:false,boot:true});
    const stale=[...h.timers.values()][0].f;
    h.elapse(12000); h.suspend(); h.elapse(80000);
    if(retire==='context') h.match._simulationOwner.cancelForContextLoss();
    else h.retireFlow();
    h.resume(); stale();
    h.receive({type:'ready'});
    await h.ready;
    assert.equal(h.stats.state,'closed');
    assert.equal(h.stats.failureReason,undefined);
    assert.equal(h.stats.closeReason,retire==='context'?'webgl-context-lost':undefined);
    assert.equal(h.match._simulationOwner,undefined);
    assert.equal(h.timers.size,0);
    assert.equal(h.visualSettles,retire==='context'?0:1);
  }
});
test('no reply in 60 seconds of foreground time freezes authority once, without silently falling back',async()=>{
  const h=harness(); await h.ready;
  h.step(); h.elapse(9999); assert.equal(h.stats.state,'running');
  h.elapse(50001); assert.equal(h.ended,10000);
  assert.equal(h.stats.failureReason,'reply-timeout');
  assert.equal(h.stats.state,'error');
  assert.equal(h.match._simulationOwner.workerStopped,true);
  assert.equal(h.game.menus.current,'pause');
  const ticks=h.clock.ticks; h.step(); assert.equal(h.clock.ticks,ticks);
  h.reply(); assert.equal(h.stats.received,0,'late reply cannot mutate the retired simulation');
});
test('background time and an idle healthy worker are not timeouts; foreground monitoring restarts',async()=>{
  const h=harness(); await h.ready;
  h.elapse(60000); assert.equal(h.ended,undefined);
  h.step(); h.elapse(300); h.match._simulationOwner.suspendReplyWatch();
  h.elapse(60000); assert.equal(h.ended,undefined);
  h.match._simulationOwner.resumeReplyWatch();
  h.elapse(9999); assert.equal(h.ended,undefined);
  h.reply(); h.elapse(60000); assert.equal(h.stats.state,'running');
  assert.equal(h.stats.received,1); h.dispose();
});
test('context loss retires a quiescent match without issuing a draw; a queued reply is ignored', async()=>{
  const h=harness(); await h.ready;
  h.step();
  h.match._simulationOwner.cancelForContextLoss();
  h.reply();
  assert.equal(h.stats.closeReason,'webgl-context-lost');
  assert.equal(h.stats.state,'closed');
  assert.equal(h.ended,0);
  assert.equal(h.listener,null);
  assert.equal(h.visualSettles,0);
  assert.equal(h.stats.received,0);
});
test('deferred aim intervals cannot grow without bound during missing fixed-tick progress', async()=>{
  const h=harness(); await h.ready;
  for (let i=0; i<1024; i++) h.step({elapsed:0});
  assert.equal(h.stats.state,'running');
  assert.equal(h.thread.messages.length,0);
  h.step({elapsed:0});
  assert.equal(h.stats.failureReason,'aim-backlog-limit');
});
test('steady pause avoids 52/60 full replies, preserves absolute ticks, and exits on a platform reset or resume', async()=>{
  const h=harness(); await h.ready;
  h.game.pause();
  for (let i=0; i<8; i++) {h.step();h.reply({pauseReady:i===7});}
  for (let i=0; i<52; i++) h.step();
  assert.equal(h.stats.sent,8); assert.equal(h.stats.presented,8);
  assert.equal(h.clock.ticks,60); assert.equal(h.match.time,123);
  assert.equal(h.stats.parkedPausedTicks,52); assert.equal(h.settled.at(-1),60);
  h.game.input._platformInputResetEpoch=1;
  h.step(); const reset=h.reply();
  assert.equal(reset.pausedTicks,52); assert.equal(reset.baseTick,60); assert.equal(reset.paused,true);
  h.match.paused=false; h.game.menus.current=null;
  h.step(); const resume=h.reply();
  assert.equal(resume.baseTick,61); assert.equal(resume.paused,false);
  assert.equal(resume.pausedTicks,undefined); h.dispose();
});
test('parked fixed-clock intervals thaw at the same tick and never become active play time',()=>{
  const source=read('../runtime/match-simulation.mjs');
  const start=source.indexOf('function step('), end=source.indexOf('function snapshotSpecial(',start);
  const m={local:{alive:true},state:'playing',paused:false,actors:[],time:75};
  const game={s3Clock:new FixedClock()}, G={game,match:m,input:{},rig:{}};
  const run=vm.runInNewContext(source.slice(start,end)+'\nstep',{
    G, camera(){},diagnosticRandom:null,
    runSimulation(g,dt,opts){g.s3Clock.advance(opts.elapsed,s=>{ if(!m.paused)m.time-=s; });},
  });
  const packet=(id,baseTick,paused,other={})=>({id,baseTick,paused,dt:STEP,count:1,camera:{mode:'other'},...other});
  for(let i=0;i<8;i++) run(packet(i+1,i,true));
  assert.equal(game.s3Clock.ticks,8);
  assert.equal(m.time,75);
  assert.throws(()=>run(packet(9,60,false,{pausedTicks:-52})),/parked ticks/);
  run(packet(9,60,false,{pausedTicks:52}));
  assert.equal(game.s3Clock.ticks,61);
  assert.equal(m.time,75-STEP);
});