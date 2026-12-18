import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFrameTimingProbe} from '../range-frame-profiler.mjs';

const fixture = ({hud=true} = {}) => {
  let clock=100, sceneWalks=0, writes=0, paintReads=0;
  const names = new Map();
  const nodes=[];
  const doc = hud ? {
    createElement(tag) {
      const e = {
        tag, style:{}, dataset:{}, attributes:{}, children:[], text:'',
        appendChild(child) { this.children.push(child); },
        addEventListener(name, callback) { names.set((this.id||this.tag)+':'+name,callback); },
        setAttribute(key,value) { this.attributes[key]=value; },
        set textContent(s) { this.text=s; if (tag==='pre') writes++; },
        get textContent() { return this.text; },
        remove() {},
      };
      nodes.push(e);
      return e;
    },
    body:{appendChild() {}},
  } : undefined;
  const mesh = {isMesh:true, visible:true, material:{type:'Standard'}, get geometry() {
    sceneWalks++; return {index:{count:33}};
  }};
  const scene = {isScene:true, children:[mesh]};
  const world = {
    queryCount:0, triangleTests:0,
    ray() { this.queryCount++; this.triangleTests+=2; return true; },
    queryBox() {},
    _capsuleDistance() { return 4; },
  };
  const paint = {flush() { clock+=.25; }, _drawQuads() {}};
  const physics = {groundProbe() { clock+=.125; world.ray(); return 17; }};
  const game = {
    R:{scene, renderer:{info:{render:{calls:5,triangles:22}}, domElement:{width:900,height:600}}, render() { clock+=.75; }},
    _frame(dt) {
      assert.equal(dt, 1/60);
      this.match.update();
      paint.flush();
      world.queryBox();
      this.R.render();
    },
    match:{update() {
      for(let i=0;i<8;i++) {
        assert.equal(physics.groundProbe(),17);
        for(let j=0;j<8;j++) assert.equal(world._capsuleDistance(),4);
      }
    }},
  };
  const navigator = {clipboard:{writeText: async text => { game.copied=text; }}};
  const env = {document:doc, navigator, __G:{
    level:{native:true,triangleWorld:world,layout:{id:'fixture'}},
    match:game.match, physics, get paint() { paintReads++; return paint; },
  }};
  const probe = createFrameTimingProbe({game,env,now:()=>clock});
  return {
    probe, game, names, nodes, counts:()=>({sceneWalks,writes,paintReads}), frame(stamp) {
      clock=stamp;
      probe.callback(1 / 60);
      game._frame(1 / 60);
      probe.record(stamp,clock-stamp,{frameRateHz:60,phase:'battle'});
    },
  };
};

test('automatic HUD performs no mesh walk and does not replace identical DOM text',async()=>{
  const f=fixture(), tracer=await f.probe.ready;
  try {
    assert.ok(tracer);
    // Identical clock sequence across windows gives identical text at cap.
    for(let i=0;i<350;i++)f.frame(100+(i+1)*(1000/60));
    const hud=f.nodes.find(e=>e.id==='inkwave-range-frame-diagnostic');
    assert.match(hud.textContent,/WebGL: 5 draws \/ 22 tris/);
    assert.match(hud.textContent,/Source BVH: 8 ray\/sweep queries \/ 16 ray\/sweep triangles/);
    assert.match(hud.textContent,/capsule 64/);
    assert.equal(f.counts().sceneWalks,0, 'a HUD tick must not touch scene mesh geometry');
    const before=f.counts().writes;
    for(let i=350;i<530;i++)f.frame(100+(i+1)*(1000/60));
    assert.equal(f.counts().writes,before, 'stable text must not reflow on subsequent HUD ticks');
    assert.ok(f.probe.snapshot().trace.scene.visibleTris===11, 'explicit full snapshot retains exact scene inspection');
    assert.ok(f.counts().sceneWalks>0);
  } finally { f.probe.dispose(); }
});

test('compact Copy skips full bounded capture encoding but leaves the exact raw capture available', async()=>{
  const f=fixture(), tracer=await f.probe.ready;
  try {
    tracer.startCapture({durationMs:1000,frameLimit:1});
    f.frame(100);
    assert.equal(JSON.parse(tracer.captureReport()).recordedFrames,1);
    const original=tracer.report;
    tracer.report=()=>{throw new Error('compact Copy should never serialize the full capture');};
    await f.names.get('inkwave-copy-frame-trace:click')();
    const compact=JSON.parse(f.game.copied);
    assert.equal(compact.schema,'inkwave-v1');
    assert.equal(compact.scene.visibleTris,11);
    assert.equal(compact.latest.calls['source-capsule-distance'],64);
    assert.equal(compact.capture,undefined);
    tracer.report=original;
    assert.equal(JSON.parse(tracer.report()).capture.recordedFrames,1);
  } finally { f.probe.dispose(); }
});

test('high-frequency CPU scopes never read per-call GPU paint owner state',async()=>{
  const f=fixture({hud:false});
  await f.probe.ready;
  try {
    f.frame(100);
    const before=f.counts().paintReads;
    f.frame(116 + 2/3);
    assert.ok(f.counts().paintReads-before<10,'paint owner reads are independent of CPU scope count');
    const latest=f.probe.snapshot().trace.latest;
    assert.equal(latest.methodCalls['source-capsule-distance'],64);
    assert.equal(latest.methodCalls['source-ray'],8);
    assert.equal(latest.methodCalls['ground-ring'],8);
    assert.equal(latest.stages['ground-ring'],1);
    assert.match(latest.sourceCallers['source-ray'][0].caller,/groundProbe/);
  } finally { f.probe.dispose(); }
});

test('same-size native roster swaps rebind a middle actor, retaining actor identity and cleanup',async()=>{
  let now=0;
  const actor=()=>({update(){now++;},character:{update(){}}});
  const left=actor(), old=actor(), right=actor(), replacement=actor();
  const game={match:{actors:[left,old,right],update(){for(const a of this.actors)a.update();}},
    _frame(){this.match.update();}};
  const originals=[old.update,replacement.update];
  const probe=createFrameTimingProbe({game,now:()=>now,env:{__G:{match:game.match,level:{native:true}}}});
  await probe.ready;
  try {
    game._frame();probe.record(0,3);
    assert.notEqual(old.update,originals[0]);
    game.match.actors[1]=replacement;
    game._frame();probe.record(17,3);
    assert.equal(old.update,originals[0], 'unlinked actor wrappers cannot retain retired artists/characters');
    assert.notEqual(replacement.update,originals[1]);
    assert.equal(probe.snapshot().trace.latest.methodCalls['actor-1'],1);
  } finally {probe.dispose();}
  assert.equal(replacement.update,originals[1]);
});
