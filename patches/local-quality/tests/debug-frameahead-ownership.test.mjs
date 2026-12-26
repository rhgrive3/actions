import assert from 'node:assert/strict';
import test from 'node:test';
import { createDebugTimeline, instrumentFrameDriver } from '../debug-common-timeline.mjs';
import { PlatformFrameDriver } from '../platform-lifecycle.mjs';

function fixture() {
  let now=100, id=0;
  const rafs=new Map(),timers=new Map(),frames=[];
  const env={
    performance:{now:()=>now},Date:{now:()=>now},document:{hidden:false},
    requestAnimationFrame(cb){rafs.set(++id,cb);return id;},
    cancelAnimationFrame(handle){rafs.delete(handle);},
    setTimeout(cb,delay){timers.set(++id,{cb,at:now+delay});return id;},
    clearTimeout(handle){timers.delete(handle);},
  };
  const owner={env,active:true,focused:true,subscribe(){return ()=>{};}};
  const timeline=createDebugTimeline({now:()=>now,sampleEvery:1});
  const driver=new PlatformFrameDriver(owner,()=>{frames.push(now);timeline.markGameFrameReported();});
  driver.ahead=()=>true;
  driver.fences={room:()=>true,mark(){},clear(){}};
  const release=instrumentFrameDriver(driver,timeline);
  driver.start();
  return {driver, timeline, frames,
    raf(time){
      now=time;const handle=driver.raf,fn=rafs.get(handle);
      assert.equal(typeof fn,'function');
      rafs.delete(handle);fn(time);
    },
    early(time){
      now=time;const handle=driver._aheadTimer, row=timers.get(handle);
      assert.ok(row && row.at<=now,'the actual FrameAhead scheduler timer is ready');
      timers.delete(handle);row.cb();
    },
    getRaf(){return rafs.get(driver.raf);},
    close(){release();driver.dispose();},
  };
}

const pending = report => report.events.filter(e=>e.kind==='raf.pending').map(e=>[e.start,e.end,e.execution]);
test('a FrameAhead timer neither consumes a browser request nor fabricates a browser timestamp',()=>{
  const f=fixture();
  try {
    f.raf(116);f.early(134);f.raf(146);
    assert.deepEqual(f.frames,[116,134,146]);
    assert.equal(f.driver.metrics.ahead,1);
    const r=f.timeline.report();
    assert.deepEqual(pending(r),[[100,116,false],[116,146,false]]);
    const timer = r.budgets.find(row=>row.start===134);
    assert.equal(timer.dispatch.path,'frame-ahead-timer');
    assert.equal(timer.rafTimestamp,null);
    assert.equal(timer.requestId,null);
    assert.equal(timer.dispatch.requestToEntryMs,null);
    assert.equal(timer.dispatch.browserRafEntryMs,null);
    assert.equal(r.scheduler.timestampCadence.samples,0,'no synthetic browser period across the timer frame');
    assert.ok(r.events.some(e=>e.kind==='frame-ahead.callback'&&e.start===134));
  } finally {f.close();}
});

test('a browser delivery covered by an early frame keeps its own timing without making another game frame',()=>{
  const f=fixture();
  try {
    f.raf(116);f.early(134);f.raf(140);f.raf(149);
    assert.deepEqual(f.frames,[116,134,149]);
    const r=f.timeline.report();
    assert.deepEqual(pending(r),[[100,116,false],[116,140,false],[140,149,false]]);
    const skipped = r.events.filter(e=>e.kind==='raf.arrival-without-game-frame');
    assert.deepEqual(skipped.map(e=>[e.start,e.end,e.execution]),[[140,140,false]]);
    assert.ok(!r.events.some(e=>e.start===140&&e.kind==='raf.callback'));
  } finally {f.close();}
});

test('a reset after an early frame retires the old request and accepts the next actual browser delivery',()=>{
  const f=fixture();
  try {
    f.raf(116);f.early(134);
    const stale=f.getRaf();
    f.driver.reset('new-generation');f.driver.schedule();
    stale(138);
    f.raf(150);
    assert.deepEqual(f.frames,[116,134,150]);
    assert.deepEqual(pending(f.timeline.report()),[[100,116,false],[134,150,false]]);
    assert.ok(!f.timeline.report().events.some(e=>e.start===138&&e.kind==='raf.arrival-without-game-frame'));
  } finally {f.close();}
});
