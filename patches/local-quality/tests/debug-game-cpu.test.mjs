import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameCpuSpans } from '../debug-game-cpu.mjs';
import { installHitchTracer } from '../range-hitch-tracer.mjs';
import { FixedClock } from '../../splatoon3/runtime/clock.mjs';
import { hudFrameSnapshot, mobileHudSnapshot } from '../hud-snapshots.mjs';

function fixture() {
  let t=0, sequence=0;
  const events=[];
  const sink={sampled:true,frameId:1,frameSpanId:'raf:1',
    now:()=>t,nextId:p=>p+':'+(++sequence),record:x=>events.push(x)};
  let selected=sink;
  const timer=createGameCpuSpans(()=>selected);
  return {timer,sink,events,advance:n=>t+=n,now:()=>t,switch:x=>{selected=x;}};
}

test('sampled roots preserve the direct ownership graph across recursive work and account only actual copy/allocations',()=>{
  const h=fixture(), cpu=h.timer;
  const outer=cpu.beginFrame('game.frame');
  h.advance(1);
  const sim=cpu.begin('game.simulation.match');
  h.advance(2);
  const fn=function(n){
    assert.equal(this.owner,true);
    const fx=cpu.begin('game.effects.update');h.advance(2);cpu.end(fx);
    cpu.noteHudObjects(5);cpu.notePadCopies(3);
    return n+1;
  };
  assert.equal(cpu.runTick(fn,{owner:true},[6],64),7);
  h.advance(3);cpu.end(sim);
  const hud=cpu.begin('game.hud.update');h.advance(2);cpu.end(hud);
  h.advance(1);cpu.end(outer);
  const e=Object.fromEntries(h.events.map(row=>[row.kind,row]));
  assert.equal(e['game.frame'].parentId,'raf:1');
  assert.equal(e['game.simulation.match'].parentId,outer.id);
  assert.equal(e['game.simulation.fixed-tick'].parentId,sim.id);
  assert.equal(e['game.effects.update'].stepId,'main-step:1:64');
  assert.equal(e['game.effects.update'].parentId,e['game.simulation.fixed-tick'].id);
  assert.equal(e['game.hud.update'].parentId,outer.id);
  assert.equal(e['game.frame'].end-e['game.frame'].start,11);
  assert.equal(e['game.simulation.match'].end-e['game.simulation.match'].start,7);
  assert.equal(e['game.hud.update'].end-e['game.hud.update'].start,2);
  assert.match(e['game.frame'].evidence,/knownHudObjects=5; copiedPadEntries=3/);
  // The timeline calculates the same union on direct children: nested work
  // is not deducted again from the game-frame root.
  const children=h.events.filter(row=>row.parentId===outer.id);
  assert.deepEqual(children.map(row=>[row.start,row.end]),[[1,8],[8,10]]);
  assert.equal(11-(10-1),2,'exclusive residual leaves 2 ms uninstrumented');
  assert.equal(cpu.selected,false);
});

test('sample and scope budgets are shared by pre-frame and render roots in one callback; disabled emits nothing',()=>{
  const h=fixture(),cpu=h.timer;
  const pre=cpu.beginFrame('game.pre-frame-debt');
  for(let i=0;i<15;i++){const x=cpu.begin('game.physics.bvh-ray');h.advance(1);cpu.end(x);}
  cpu.end(pre);
  const root=cpu.beginFrame('game.frame');
  for(let i=0;i<13;i++){const x=cpu.begin('game.physics.bvh-ray');h.advance(1);cpu.end(x);}
  cpu.end(root);
  assert.equal(h.events.filter(x=>x.kind==='game.physics.bvh-ray').length,12);
  assert.match(h.events.find(x=>x.kind==='game.pre-frame-debt').evidence,/omittedSpans=3/);
  assert.match(h.events.find(x=>x.kind==='game.frame').evidence,/omittedSpans=13/);
  const n=h.events.length;
  h.sink.sampled=false;assert.equal(cpu.beginFrame('game.frame'),null);
  h.switch(null);assert.equal(cpu.beginAsync('game.readiness.world'),null);
  assert.equal(cpu.outsideAudio((x)=>x+2,null,[4]),6);assert.equal(h.events.length,n);
});

test('reentrant frame, exception and replaced capture never corrupt synchronous ownership or game throws',()=>{
  const h=fixture(),cpu=h.timer;
  const frame=cpu.beginFrame('game.frame'),failure=Error('preserve original object');
  assert.throws(()=>cpu.runTick(function(){
    const nested=cpu.beginFrame('game.frame');
    h.advance(5);cpu.end(nested);throw failure;
  },null,[],3),e=>e===failure);
  assert.equal(h.events[0].parentId,h.events[1].id);
  assert.equal(h.events[1].parentId,frame.id);
  h.sink.record=()=>{throw Error('debug collector failure');};
  h.advance(1);
  assert.doesNotThrow(()=>cpu.end(frame));
  assert.equal(cpu.selected,false);
  const stale=cpu.beginFrame('game.frame');
  h.switch(null);
  assert.doesNotThrow(()=>cpu.end(stale));
  assert.equal(cpu.selected,false);
});

test('owned awaits use their measured elapsed lifetime but are excluded from CPU/wait partitions',async()=>{
  const h=fixture(),cpu=h.timer;
  h.sink.sampled=false;
  const wait=cpu.beginAsync('game.readiness.world');
  const f=Promise.resolve(17);h.advance(21);
  assert.equal(await f,17);wait.finish(true);wait.finish(false);
  const row=h.events[0];
  assert.equal(h.events.length,1);assert.equal(row.end-row.start,21);
  assert.equal(row.track,'game-async');assert.equal(row.execution,false);
  assert.equal(row.partition,undefined);assert.match(row.evidence,/await-elapsed; returned/);
  const active=Array.from({length:9},()=>cpu.beginAsync('game.readiness.characters'));
  assert.equal(active.filter(Boolean).length,8);
  active[0].finish(false);
  assert.match(h.events[1].evidence,/threw/);
  const n=h.events.length;h.switch(null);
  active[1].finish(true);assert.equal(h.events.length,n);
});

test('real tracer and FixedClock use identical gameplay calls and outputs with CPU timeline off and on',()=>{
  function run(enabled) {
    const h=fixture(), calls=[], clock=new FixedClock();
    const physics={groundProbe(){h.advance(1);calls.push('ground');return 12;}};
    const nav={path(start,end){calls.push(start,end);h.advance(2);return [start,end];}};
    const ch={
      _buildPose(v){calls.push(v);physics.groundProbe();},
      _updateLod(){h.advance(1);calls.push('lod');},
      skeleton:{update(){h.advance(1);calls.push('bones');}},
      update(v){this._buildPose(v);this._updateLod();}
    };
    const bot={update(v){nav.path(v,v+1);}};
    const actor={bot,character:ch,update(v){bot.update(v);ch.update(v);}};
    const m={actors:[actor],update(dt){actor.update(dt);}};
    const scene={updateMatrixWorld(){ch.skeleton.update();}};
    const R={scene,resize(){h.advance(1);calls.push('resize');},render(){this.resize();scene.updateMatrixWorld();}};
    const audio={play(s){calls.push(s);h.advance(1);return 'unchanged';}};
    const G={match:m,level:{native:false},physics,nav,audio};
    const game={match:m,R,s3Clock:clock,_frame(dt){
      const ticks=clock.advance(dt,s=>m.update(s),4);R.render();return ticks;
    }};
    const env={__G:G};if(enabled)env.__inkwaveDebugTimeline=h.sink;
    const trace=installHitchTracer(game,{env,now:h.now});
    const frames=[game._frame(1/60),game._frame(1/30)];
    assert.equal(audio.play('audio-key-stays-local'),'unchanged');
    const row=trace.snapshot();trace.dispose();
    assert.equal(game._iwGameCpu,undefined);
    return {events:h.events,frames,calls,ticks:clock.ticks,legacyQueryAvailable:row.latest!=null};
  }
  const off=run(false),on=run(true);
  assert.deepEqual(on.calls,off.calls);
  assert.deepEqual(on.frames,off.frames);assert.equal(on.ticks,off.ticks);
  assert.equal(off.events.length,0);
  assert.equal(on.events.filter(r=>r.kind==='game.simulation.fixed-tick').length,3);
  for(const kind of ['game.ai.bot','game.ai.path','game.physics.ground','game.render.resize',
    'game.render.scene-matrix','game.animation.bone-palette','game.audio.schedule'])
    assert.ok(on.events.some(r=>r.kind===kind),kind);
  assert.equal(on.events.find(r=>r.kind==='game.audio.schedule').partition,'outside');
  assert.doesNotMatch(JSON.stringify(on.events),/audio-key/);
});

test('intentional HUD allocation count increments on the actual cache creation, not every update',()=>{
  const game={_iwGameCpu:{noteHudObjects(n){record.push(n);}},settings:{},minimap:{canvas:null}},record=[];
  const a={ink:20,hp:99,weaponId:'test',weaponRunner:{},specialReady:()=>true,specialFrac:()=>1};
  const PLAYER={inkMax:100,hp:100},SUB={bomb:{inkCost:10}},m={time:20,teamSummary:()=>[]},w={kind:'test'};
  const first=hudFrameSnapshot(game,m,a,w,0,[],[],null,false,PLAYER,SUB);
  const second=hudFrameSnapshot(game,m,a,w,1,[],[],null,false,PLAYER,SUB);
  assert.equal(first,second);assert.deepEqual(record,[5]);
  const newer={_iwGameCpu:game._iwGameCpu};
  assert.equal(mobileHudSnapshot(newer,a,w,PLAYER,10),mobileHudSnapshot(newer,a,w,PLAYER,10));
  assert.deepEqual(record,[5,5]);
});

test('same collector reset: stale sync/async tokens never leak timings or release new-generation async slots',()=>{
 const h=fixture(),s=h.sink,c=h.timer;s.captureEpoch=1;
 const old=Array.from({length:8},(_,i)=>c.beginAsync('old-'+i));const parent=c.beginFrame('old-frame');
 s.captureEpoch++;assert.equal(c.selected,false);assert.equal(c.begin('old-nested'),null);
 const fresh=Array.from({length:8},(_,i)=>c.beginAsync('new-'+i));assert.ok(fresh.every(Boolean));
 for(const t of old)t.finish(true);assert.equal(c.beginAsync('overflow'),null);
 c.end(parent);for(const t of fresh)t.finish(true);
 assert.equal(h.events.length,8);assert.ok(h.events.every(e=>e.kind.startsWith('new-')));
});
