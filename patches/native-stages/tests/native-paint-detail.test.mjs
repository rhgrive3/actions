import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeFixture } from './fixture.mjs';
import { convertSource } from '../runtime/source-convert.mjs';

let runtime;
async function setup(slope=0, realWriter=false) {
  const f=await(runtime||=nativeFixture({renderOnly:true})),{THREE}=f;
  const rows=[];let vertex=0;
  for(let tile=0;tile<24;tile++){
    const x=tile*16;
    rows.push('o Fld_Floor'+tile,'usemtl Concrete00');
    const normal=new THREE.Vector3(0,1,-slope).normalize();
    for(const p of [[x,0,0],[x,8*slope,8],[x+8,0,0],[x+8,8*slope,8]])rows.push('v '+p.join(' '),'vn '+normal.toArray().join(' '));
    const [a,b,c,d]=[1,2,3,4].map(i=>`${vertex+i}//${vertex+i}`);rows.push(`f ${a} ${b} ${c}`,`f ${c} ${b} ${d}`);vertex+=4;
  }
  const data=convertSource({id:'detail',bounds:{minX:0,maxX:400,minZ:0,maxZ:8},spawnPads:[[2,0,2],[390,0,2]],spawnBarrier:0},rows.join('\n'),'newmtl Concrete00\nKd 1 1 1\n',{});
  f.G.level=new f.NativeLevel(data);f.G.netm=null;
  const state={target:null,autoClear:true,scissorTest:false,color:new THREE.Color(),alpha:1,draws:0,vertices:0};
  const renderer={
    capabilities:{getMaxAnisotropy:()=>1},
    getContext:()=>({}),initRenderTarget(){},getRenderTarget:()=>state.target,setRenderTarget:v=>state.target=v,
    getClearColor:o=>o.copy(state.color),getClearAlpha:()=>state.alpha,setClearColor:(c,a)=>{state.color.set(c);state.alpha=a;},
    getViewport:o=>o.set(2,3,400,300),getScissor:o=>o.set(4,5,300,200),setViewport(){},setScissor(){},
    getScissorTest:()=>state.scissorTest,setScissorTest:v=>state.scissorTest=v,clear(){},
    render(scene){state.draws++;state.vertices+=scene.children[0].geometry.drawRange.count;},
    get autoClear(){return state.autoClear;},set autoClear(v){state.autoClear=v;},
  };
  class Paint extends f.PaintSystem{
    _initGPU(){if(realWriter)return super._initGPU();this.mat=new THREE.ShaderMaterial({vertexShader:'void main() { gl_Position = vec4(0.0); }',fragmentShader:'precision highp float;\nvoid main() { float team = 0.0; gl_FragColor = vec4(team, 1.0, 0.5, 1.0); }'});this.texture=new THREE.Texture();this.dryMesh={visible:false};this._dryU={uDry:{value:0}};}
    _pushQuad(...args){if(realWriter)return super._pushQuad(...args);}
    _drawQuads(){if(realWriter)return super._drawQuads();}
    clear(){if(realWriter)return super.clear();this.grid.fill(0);this.growing.length=0;}
    dispose(){if(realWriter)return super.dispose();this.mat.dispose();this.texture.dispose();}
  }
  const paint=f.G.paint=new Paint(renderer,f.G.level,{atlasSize:1024,maxDensity:3.2768});
  const material=f.nativeInkMaterial(paint,null,null),detail=paint.nativeDetail;
  assert.ok(detail);
  const stamp=(x,seed=.2,kind='ink-contact')=>{
    const face=f.G.level.faces.find(f=>x>f.bounds[0][0]&&x<f.bounds[1][0]);
    paint.splat(new THREE.Vector3(x,4*slope,4),1,0,{face:face.id,kind,seed,instant:true,stretch:new THREE.Vector3(0,0,1),stretchAmt:-.2});
  };
  return {f,paint,detail,renderer,state,material,stamp};
}

test('native detail retains immutable coverage after pooled growth records are reused',async()=>{
  const t=await setup();
  for(let n=0;n<40;n++)t.stamp(4,n/41);
  const records=[...t.detail.pages.values()][0].records;
  assert.equal(records.size,40);
  assert.equal(new Set([...records.values()].map(r=>r.g.seed)).size,40);
  const grid=Array.from(t.paint.grid);t.paint.flush(0);
  assert.deepEqual(Array.from(t.paint.grid),grid,'detail is not a second gameplay paint owner');
  assert.ok(t.state.vertices>0,'source triangles, rather than replacement floor quads, are rasterized');
  assert.equal(t.detail.target.width,1024);assert.equal(t.detail.target.height,1024);
  assert.equal(t.state.target,null);assert.equal(t.state.autoClear,true);assert.equal(t.state.scissorTest,false);
  t.paint.dispose();t.material.dispose();
});

test('native detail has sixteen resident pages and replays an evicted floor on revisit',async()=>{
  const t=await setup();t.stamp(4);t.paint.setView(new t.f.THREE.Vector3(4,8,4));t.paint.flush(0);
  const original=[...t.detail.pages.values()][0],snapshot=[...original.records.values()][0];
  for(let tile=1;tile<24;tile++){
    t.stamp(tile*16+4,tile/25);t.paint.setView(new t.f.THREE.Vector3(tile*16+4,8,4));t.paint.flush(0);
  }
  assert.ok(t.detail.pages.size>16);assert.equal(t.detail.slots.filter(Boolean).length,16);
  assert.equal(original.slot,-1);assert.equal(original.records.get(snapshot.id),snapshot);
  const before=t.state.vertices;t.paint.setView(new t.f.THREE.Vector3(4,8,4));t.paint.flush(0);
  assert.ok(original.slot>=0&&original.ready);assert.ok(t.state.vertices>before);
  t.paint.dispose();t.material.dispose();
});

test('native detail clearing and disposal release history and restore the paint owner',async()=>{
  const t=await setup();t.stamp(4);t.paint.flush(0);
  assert.ok(t.detail.pages.size>0);
  t.paint.clear();assert.equal(t.detail.pages.size,0);assert.ok(t.detail.slots.every(v=>v===null));
  assert.ok(t.detail.uniforms.uNativeDetailPages.value.every(v=>v.toArray().every(x=>x===0)));
  t.stamp(4,.3);t.paint.flush(0);assert.ok(t.detail.pages.size>0);
  t.paint.dispose();assert.equal(t.detail.disposed,true);assert.equal(t.paint.nativeDetail,null);assert.equal(t.detail.pages.size,0);
  t.detail.dispose();t.material.dispose();
});

test('native detail follows an inclined source floor in its own plane',async()=>{
  const t=await setup(.75);t.stamp(4);t.paint.setView(new t.f.THREE.Vector3(4,12,4));
  const grid=Array.from(t.paint.grid);t.paint.flush(0);
  const page=t.detail.slots.find(Boolean);assert.ok(page?.ready);
  assert.ok(Math.abs(page.plane.n.y-.8)<1e-5);assert.ok(Math.abs(page.plane.n.z+.6)<1e-5);
  assert.ok(t.state.vertices>0);assert.deepEqual(Array.from(t.paint.grid),grid);
  t.paint.dispose();t.material.dispose();
});

test('native detail follows the game camera when PaintSystem.setView is unused',async()=>{
  const t=await setup();
  for(let tile=0;tile<24;tile++)t.stamp(tile*16+4,tile/25);
  t.f.G.camera={position:new t.f.THREE.Vector3(4,8,4)};
  t.paint.flush(0);
  const first=[...t.detail.pages.values()].find(p=>p.x===0);
  assert.ok(first.slot>=0&&first.ready,'a distant bot stamp must not move the local detail view');
  t.paint.dispose();t.material.dispose();t.f.G.camera=null;
});

test('native detail hysteresis holds resident pages while the camera oscillates across the sixteen-page boundary',async()=>{
  const t=await setup(),{THREE}=t.f,d=t.detail;
  for(let tile=0;tile<24;tile++)t.stamp(tile*16+4,tile/25);
  const view=x=>new THREE.Vector3(x,0,4),setKey=()=>d.slots.filter(Boolean).map(p=>p.key).sort().join('|');
  // Selection is re-evaluated once per 2 m cell, at the first camera position
  // that enters the cell. Find the first resident-set change between two such
  // entry points, then oscillate across exactly that pair.
  let before=null,after=null,last=null,cell=null,entry=null;
  for(let x=0;x<=384&&after===null;x+=.5){
    const c=Math.floor(x/2);if(c===cell)continue;
    t.paint.setView(view(x));t.paint.flush(0);const key=setKey();
    if(last!==null&&key!==last){before=entry;after=x;}
    last=key;cell=c;entry=x;
  }
  assert.ok(after!==null,'a sixteen-page selection boundary exists in the stage');
  let changes=0,previous=setKey();
  for(let i=0;i<40;i++){
    const x=i%2?after:before;t.paint.setView(view(x));t.paint.flush(0);
    const key=setKey();if(key!==previous)changes++;previous=key;
    // The page whose centre is nearest the camera always keeps a slot.
    let nearest=null,best=Infinity;for(const page of d.pages.values()){const s=page.center.distanceToSquared(view(x));if(s<best){best=s;nearest=page;}}
    assert.ok(nearest.slot>=0&&nearest.ready,'the camera page stays resident');
  }
  assert.ok(changes<=2,`an oscillation across the boundary must not swap pages each step (${changes} changes)`);
  t.paint.dispose();t.material.dispose();
});

test('native detail publishes no partial page after re-entry until the whole replay has landed',async()=>{
  const t=await setup(),{THREE}=t.f,d=t.detail;
  // More records than one frame may replay. Re-entry must fall back to the
  // coarse atlas; a slot holding half a replay would show missing ink.
  // Other painted floors make the sixteen-slot eviction observable.
  for(let tile=1;tile<24;tile++)t.stamp(tile*16+4,tile/25);
  for(let n=0;n<200;n++)t.stamp(4,(n+.5)/201);
  // Guard bands can place a stage-edge chart's page on the z=-8 row.
  const page=[...d.pages.values()].find(p=>p.x===0&&p.records.size>=200);
  assert.ok(page);
  t.paint.setView(new THREE.Vector3(372,0,4));for(let k=0;k<3;k++)t.paint.flush(0);
  assert.equal(page.slot,-1);
  t.paint.setView(new THREE.Vector3(4,0,4));t.paint.flush(0);
  assert.ok(page.slot>=0,'page re-enters the selection');
  assert.ok(page.pending.size>0,'one frame cannot replay all 200 records');
  assert.ok(!page.ready);
  const slotValue=d.uniforms.uNativeDetailPages.value[page.slot];
  assert.ok(slotValue.toArray().every(v=>v===0),'a not-yet-replayed slot publishes no detail, so the coarse atlas is used');
  for(let k=0;k<4&&page.pending.size;k++)t.paint.flush(0);
  assert.equal(page.pending.size,0);
  assert.ok(page.ready);
  assert.ok(d.uniforms.uNativeDetailPages.value[page.slot].toArray().some(v=>v!==0),'a replayed slot publishes its plane');
  t.paint.dispose();t.material.dispose();
});

test('native detail uses DoubleSide and physical target.scissor without mutating renderer viewport/scissor', async () => {
  const t = await setup();
  const { THREE } = t.f, d = t.detail;
  assert.equal(d.material.side, THREE.DoubleSide);
  let scissorCalls = 0, viewportCalls = 0, scissorTestCalls = 0;
  const observedScissors = [];
  t.renderer.setScissor = () => { scissorCalls++; };
  t.renderer.setViewport = () => { viewportCalls++; };
  t.renderer.setScissorTest = () => { scissorTestCalls++; };
  const origSetRT = t.renderer.setRenderTarget;
  t.renderer.setRenderTarget = (rt) => {
    if (rt === d.target && d.target.scissorTest) observedScissors.push(d.target.scissor.toArray());
    return origSetRT(rt);
  };
  t.stamp(4, 0.25);
  t.paint.setView(new THREE.Vector3(4, 8, 4));
  t.paint.flush(0);
  assert.equal(scissorCalls, 0, 'must not call renderer.setScissor (DPR double-scaling bug)');
  assert.equal(viewportCalls, 0, 'must not call renderer.setViewport');
  assert.equal(scissorTestCalls, 0, 'must not call renderer.setScissorTest');
  assert.ok(observedScissors.length > 0 && observedScissors.every(s => s[2] === 256 && s[3] === 256));
  assert.equal(d.target.scissorTest, false, 'target.scissorTest reset in finally');
  t.paint.dispose(); t.material.dispose();
});

test('native detail separates bodyOnly and full growth and finalizes floor on dripOnly', async () => {
  const t = await setup();
  const d = t.detail, face = t.f.G.level.faces[0];
  const g = { R: 1, seed: 0.37, kind: 0, team: 0, dripDur: 1, entries: [face, 4, 4, 0, 0, 1, 0], entryStride: 7, entryRadius: 1 };
  t.paint._emitGrowth(g, 3, 0, false, true);
  const rec = d.records.get(g);
  assert.ok(rec);
  assert.equal(rec.hasBody, true);
  assert.equal(rec.bodyTn, 3);
  assert.equal(rec.hasFull, false);
  assert.equal(rec.tn, 0, 'bodyOnly must not lock full growth tn to 3');
  t.paint._emitGrowth(g, 0.25, 0.1, false, false);
  assert.equal(rec.hasFull, true);
  assert.equal(rec.tn, 0.25);
  t.paint._emitGrowth(g, 1.8, 0.5, true, false);
  assert.equal(rec.tn, 3, 'dripOnly must finalize floor growth to tn=3');
  t.paint.dispose(); t.material.dispose();
});

const published = (detail, page) => page.slot >= 0 && detail.uniforms.uNativeDetailPages.value[page.slot].w > 0;
const wetFlush = (paint, frames=1) => { for(let i=0;i<frames;i++)paint.flush(0.1); };

test('native detail uses base while a ready late slot is backpressured, then republishes on upload', async () => {
  const t = await setup(), d = t.detail;
  // Real native PaintSystem -> detail record -> flush; no mock page changes.
  t.paint.setView(new t.f.THREE.Vector3(4, 0, 4));
  t.stamp(4); t.stamp(20); t.stamp(36);
  t.paint.flush(0);
  const early=d.slots[0], late=d.slots.find(p=>p?.x===16), other=d.slots.find(p=>p?.x===32);
  assert.equal(early.x, 0);
  assert.ok(published(d, late) && published(d, other));
  const lateSlot=late.slot, orig=d._emitRecord;
  let work=0, dryDraws=0, lateDraws=0;
  const render=t.renderer.render;
  d._emitRecord=function(r){work++;return orig.call(this,r);};
  t.renderer.render=(scene,cam)=>{
    if(scene===d._dryScene)dryDraws++;
    if(scene===d.scene && d.target.scissor.x===(lateSlot%4)*256 && d.target.scissor.y===Math.floor(lateSlot/4)*256){
      lateDraws++;
      assert.ok(!published(d,late),'unpublished throughout drawing');
    }
    return render(scene,cam);
  };
  t.stamp(20,0.7);
  for(let step=0;step<3;step++){
    for(let i=0;i<128;i++)t.stamp(4,(step*128+i+2)/400);
    const grid=t.paint.grid.slice(), before=work;
    wetFlush(t.paint);
    assert.equal(work-before,128,'frame record ceiling is unchanged');
    assert.equal(late.pending.size,1);
    assert.equal(late.ready,true,'wet GPU slot is not evicted, cleared, or left undried');
    assert.equal(late.slot,lateSlot);
    assert.equal(published(d,late),false,'stale page must not mask the base atlas');
    assert.ok(published(d,early) && published(d,other));
    assert.deepEqual(t.paint.grid,grid,'display changes cannot affect ownership');
  }
  assert.ok(dryDraws>0);
  const before=work;
  wetFlush(t.paint);
  assert.equal(work-before,1);
  assert.equal(lateDraws,1);
  assert.ok(published(d,late));
  assert.equal(late.slot,lateSlot);
  assert.equal(d.uniforms.uNativeDetailCount.value,Math.max(early.slot,late.slot,other.slot)+1);
  t.paint.dispose(); t.material.dispose();
});

test('native detail stays coarse after either pending or nonresident history drops, until paint.clear()', async () => {
  for(const resident of [false,true]){
    const t=await setup(), d=t.detail;
    const view=x=>t.paint.setView(new t.f.THREE.Vector3(x,0,4));
    view(4); t.stamp(4);
    const target=[...d.pages.values()].find(p=>p.x===0);
    if(resident) t.paint.flush(0);
    for(let n=1;n<512;n++)t.stamp(4,n/515);
    assert.equal(target.records.size,512);
    if(resident)t.stamp(4,513/515);
    t.stamp(4,514/515); // exceed the cap, possibly while resident queue is full
    t.stamp(20);
    assert.ok(target.incomplete);
    assert.equal(target.records.size,0);
    assert.equal(target.pending.size,0);
    for(let k=0;k<5;k++){view(k%2?380:4);wetFlush(t.paint);}
    assert.equal(target.slot,-1);
    assert.equal(published(d,target),false);
    assert.ok(published(d,[...d.pages.values()].find(p=>p.x===16)),'healthy floor unaffected');
    t.paint.clear();view(4);t.stamp(4);wetFlush(t.paint);
    const newPage=[...d.pages.values()].find(p=>p.x===0);
    assert.notEqual(target,newPage);
    assert.ok(published(d,newPage),'same coordinates in new ink epoch can use fine detail');
    t.paint.dispose(); t.material.dispose();
  }
});

test('native detail retains submitted history while resident, but never after eviction or pruned growth', async () => {
  for(const cause of ['eviction','regrowth','finalize','failed-upload']){
    const t=await setup(), d=t.detail, view=x=>t.paint.setView(new t.f.THREE.Vector3(x,0,4));
    const face=t.f.G.level.faces.find(f=>4>f.bounds[0][0]&&4<f.bounds[1][0]);
    const growing={R:1,seed:.13,kind:0,team:0,dripDur:1,entries:[face,4,4,0,0,1,0],entryStride:7,entryRadius:1};
    view(4); t.paint._emitGrowth(growing,.2,.1,false);t.paint.flush(0);
    const target=[...d.pages.values()].find(p=>p.x===0);
    assert.ok(published(d,target));
    const first=d.records.get(growing).id;
    for(let n=0;n<512;n++){
      t.stamp(4,(n+.5)/513);
      if((n+1)%64===0)t.paint.flush(0);
    }
    assert.equal(target.records.size,512);
    assert.equal(target.records.has(first),false);
    assert.equal(target.pending.size,0);
    assert.ok(target.hasDroppedRecords);
    assert.ok(published(d,target),'oldest record was drawn; the resident tile is intact');
    if(cause==='failed-upload'){
      t.stamp(4,0.97);
      const render=t.renderer.render;
      t.renderer.render=(scene,camera)=>{
        if(scene===d.scene)throw new Error('synthetic draw submission failure');
        return render(scene,camera);
      };
      assert.throws(()=>t.paint.flush(0),/draw submission failure/);
      t.renderer.render=render;
    }else if(cause==='eviction'){
      for(let tile=1;tile<24;tile++)t.stamp(tile*16+4,tile/25);
      view(372);t.paint.flush(0);
      assert.equal(target.slot,-1);
      view(4);
    }else if(cause==='regrowth')t.paint._emitGrowth(growing,.3,.2,false);
    else t.paint._emitGrowth(growing,1.5,.9,true);
    for(let k=0;k<5;k++)t.paint.flush(0);
    assert.ok(target.incomplete,cause);
    assert.equal(target.slot,-1);
    assert.equal(published(d,target),false);
    t.paint.dispose(); t.material.dispose();
  }
});

test('native detail shader decoration and nativeInkGeometry CW winding normalization', async () => {
  const t = await setup();
  const { THREE } = t.f, d = t.detail;
  const stencilGLSL = d.decorate('uniform sampler2D uPaint; varying vec2 vPaintUv; varying vec3 vWPos; varying vec3 vWNorm;', true);
  assert.match(stencilGLSL, /#define IW_NATIVE_DETAIL_STENCIL/);
  const mainSample = d.decorate(
    'uniform float uInkClock; void main() { float near = 1.0 - smoothstep(0.9, 2.4, texFoot); vec3 team = mix(uTeamA, uTeamB, tm); vec2 outN = -gradA / max(length(gradA), 1e-4); }',
    false
  );
  assert.match(mainSample, /iwPlaneToFace/);
  assert.doesNotMatch(mainSample, /uNativeDetailOverflow|iwCombinePaint/);
  assert.match(mainSample, /iwNearActive = near > 0.0;/);
  // nativeInkGeometry preserves source triangle vertex order (ink-chunks contract)
  const srcLevel = {
    faces: [{
      id: 0, turf: true, wall: false, su: 4, sv: 4,
      origin: new THREE.Vector3(0, 0, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, -1), n: new THREE.Vector3(0, 1, 0),
      atlas: { x: 0, y: 0, pad: 2, ppm: 8 }, triangles: [0],
    }],
    data: { triangles: new Float32Array([0, 0, 0, 4, 0, -4, 4, 0, 0]) },
  };
  const geo = t.f.nativeInkGeometry(srcLevel, { paintFaces: srcLevel.faces, size: 512 });
  assert.deepEqual(Array.from(geo.getAttribute('position').array), [0, 0, 0, 4, 0, -4, 4, 0, 0]);
  geo.dispose();
  t.paint.dispose(); t.material.dispose();
});

test('native detail restores scissorTest=true for previous customRT on normal and throwing flushes', async () => {
  const t = await setup();
  const { THREE } = t.f, d = t.detail;
  const customRT = { label: 'customRT' };
  t.state.target = customRT;
  t.state.scissorTest = true;
  // Simulate a renderer where setRenderTarget(target) mutates scissorTest
  const origSetRT = t.renderer.setRenderTarget;
  t.renderer.setRenderTarget = (rt) => {
    if (rt === d.target) t.state.scissorTest = d.target.scissorTest;
    return origSetRT(rt);
  };
  t.stamp(4, 0.25);
  t.paint.setView(new THREE.Vector3(4, 8, 4));
  t.paint.flush(0);
  assert.equal(t.state.target, customRT);
  assert.equal(t.state.scissorTest, true, 'scissorTest=true must be restored after normal flush');
  // Throwing flush must also restore scissorTest=true
  const page = d.slots.find(Boolean);
  page.pending.set(999999, { g: {}, tn: 0, dT: 1 });
  const origEmit = d.emit;
  d.emit = () => { throw new Error('synthetic flush error'); };
  assert.throws(() => d.flush(), /synthetic flush error/);
  d.emit = origEmit;
  assert.equal(published(d,page),false,'a failed upload cannot leave stale detail published');
  assert.ok(page.needsClear && page.replaying && page.pending.size===page.records.size);
  t.paint.flush(0);
  assert.ok(published(d,page),'a complete history can be redrawn within the usual budget');
  assert.equal(t.state.target, customRT);
  assert.equal(t.state.scissorTest, true, 'scissorTest=true must be restored after throwing flush');
  t.paint.dispose(); t.material.dispose();
});

test('native detail replay aDetailWet per-vertex attribute, wetUntil rebuild, and dryAcc idle reset/clamp', async () => {
  const t = await setup();
  const { THREE } = t.f, d = t.detail;
  assert.equal(d._detailWetU, undefined, 'uDetailWet uniform must be replaced by per-vertex aDetailWet');
  assert.match(d.material.vertexShader, /attribute float aDetailWet;/);
  assert.match(d.material.vertexShader, /varying float vDetailWet;/);
  assert.match(d.material.vertexShader, /vDetailWet\s*=\s*aDetailWet;/);
  assert.match(d.material.fragmentShader, /varying float vDetailWet;/);
  assert.match(d.material.fragmentShader, /vec4\(team, vDetailWet,/);
  // Record two splats at distinct clocks on tile 0 so replay has two distinct wet levels
  t.paint.clock = 0;
  t.stamp(4, 0.1);
  t.paint.setView(new THREE.Vector3(4, 0, 4));
  t.paint.flush(0);
  t.paint.clock = 3.0;
  t.stamp(4, 0.2);
  t.paint.flush(0);
  const page0 = [...d.pages.values()].find(p => p.x === 0);
  assert.ok(page0 && page0.records.size >= 2);
  // Evict page0 by moving far away and filling 16+ other slots
  for (let tile = 1; tile < 22; tile++) t.stamp(tile * 16 + 4, (tile % 9 + 1) / 10);
  t.paint.setView(new THREE.Vector3(340, 0, 4));
  t.paint.flush(0);
  assert.equal(page0.slot, -1, 'page0 should be evicted');
  // Re-enter page0 at clock=4.0; all splats for page0 must render in 1 draw with per-vertex aDetailWet
  t.paint.clock = 4.0;
  t.paint.setView(new THREE.Vector3(4, 0, 4));
  let page0Draws = 0;
  const page0VertWets = [];
  const origRender = t.renderer.render;
  t.renderer.render = (scene, cam) => {
    if (scene === d.scene && page0.slot >= 0) {
      const sx = (page0.slot % 4) * 256, sy = Math.floor(page0.slot / 4) * 256;
      if (d.target.scissor.x === sx && d.target.scissor.y === sy) {
        page0Draws++;
        const { start, count } = d.geometry.drawRange;
        for (let i = start; i < start + count; i++) page0VertWets.push(d.arrays.aDetailWet[i]);
      }
    }
    return origRender(scene, cam);
  };
  t.paint.flush(0);
  t.renderer.render = origRender;
  assert.ok(page0.slot >= 0 && page0.ready, 'page0 should finish replay');
  assert.equal(page0Draws, 1, 'replay with distinct birthClocks must not split draws for a slot');
  const wet0 = 1 - (4.0 - 0) * 40 / 255;
  const wet1 = 1 - (4.0 - 3.0) * 40 / 255;
  assert.ok(page0VertWets.length > 0, 'replayed vertices must carry aDetailWet values');
  assert.ok(page0VertWets.some(w => Math.abs(w - wet0) < 1e-5), `expected wet0=${wet0} in aDetailWet`);
  assert.ok(page0VertWets.some(w => Math.abs(w - wet1) < 1e-5), `expected wet1=${wet1} in aDetailWet`);
  assert.ok(page0VertWets.every(w => Math.abs(w - wet0) < 1e-5 || Math.abs(w - wet1) < 1e-5), 'all replayed vertices must match exact continuous wetness');
  assert.equal(d._currentWet, 1.0, '_currentWet must reset to 1.0 after replay flush');
  assert.ok(page0.wetUntil > 4.0, 'replayed wet records must rebuild page.wetUntil so drying continues');
  // Large dt jump is clamped to <= 12/255 per frame
  const dryValues = [];
  t.renderer.render = (scene, cam) => {
    if (scene === d._dryScene) dryValues.push(d._dryU.uDry.value);
    return origRender(scene, cam);
  };
  t.paint.flush(5.0);
  t.renderer.render = origRender;
  assert.ok(dryValues.length >= 1 && dryValues.every(v => v <= 12 / 255 + 1e-9), 'dryStep must clamp to 12/255');
  // Once all slots are dry, _dryAcc resets to 0 during idle
  // (a clock jump alone dries nothing: each frame removes at most 12/255)
  for (let i = 0; i < 40; i++) t.paint.flush(1.0);
  assert.equal(d._dryAcc, 0, '_dryAcc must reset to 0 when no wet ready slots remain');
  t.paint.dispose(); t.material.dispose();
});

test('page mask defaults ON, disables on ?nativeInkPageMask=0, and retains derivative and exact position selection with fallback',async()=>{
 const t=await setup(),d=t.detail;
 assert.equal(d.vertexPageMask,true,'vertexPageMask must default to true');
 const frag='uniform float uInkClock; void main() { }';
 const candidate=d.decorate(frag);
 d.vertexPageMask=false;
 const original=d.decorate(frag);
 d.vertexPageMask=true;
 const vertex=d.decoratePageMaskVertex('#include <common>\nvoid main(){vNativeDetailPlane = nativeDetailPlane;}');
 const stencil=d.decoratePageMaskVertex('attribute float nativeDetailPlane;void main(){gl_Position=vec4(0.0);}',true);
 assert.match(vertex,/flat varying highp uint vNativePageMask/);
 assert.match(vertex,/iwSetPageMask\(nativeDetailPlane\)/);
 assert.match(stencil,/iwSetPageMask\(nativeDetailPlane\)/);
 assert.match(candidate,/vNativePageMask & \(1u<<uint\(i\)\)/);
 assert.match(candidate,/else \{vec4 page=uNativeDetailPages\[i\]/);
 assert.doesNotMatch(original,/vNativePageMask/);
 for(const needle of ['vec3 worldDx=dFdx(vWPos),worldDy=dFdy(vWPos);','vec2 p=vec2(dot(vWPos,u.xyz)-u.w,dot(vWPos,v.xyz)-v.w);','if(p.x>=0.0&&p.x<8.0&&p.y>=0.0&&p.y<8.0)','iwPaintDx=vec2(dot(worldDx,bestU),dot(worldDx,bestV))*30.0/1024.0;'])
  assert.ok(candidate.includes(needle)&&original.includes(needle),needle);
 assert.match(d.decorate('uniform sampler2D uPaint; varying vec2 vPaintUv; varying vec3 vWPos; varying vec3 vWNorm;',true),/flat varying highp uint vNativePageMask/);
 t.paint.dispose();t.material.dispose();

 // Verify ?nativeInkPageMask=0 disables vertexPageMask on construction
 const prevLocation=t.f.context.location;
 t.f.context.location={search:'?nativeInkPageMask=0'};
 try{
  const tOff=await setup();
  assert.equal(tOff.detail.vertexPageMask,false,'?nativeInkPageMask=0 must disable vertexPageMask');
  assert.doesNotMatch(tOff.detail.decorate(frag),/vNativePageMask/);
  tOff.paint.dispose();tOff.material.dispose();
 }finally{
  if(prevLocation===undefined)delete t.f.context.location;
  else t.f.context.location=prevLocation;
 }
});

test('GPU #3: Step A dry pass batches all wet ready non-needsClear slots into 1 draw call with scissorTest=false', async () => {
  const t = await setup();
  const { THREE } = t.f, d = t.detail;
  t.paint.clock = 0;
  for (let tile = 0; tile < 4; tile++) t.stamp(tile * 16 + 4, (tile + 1) / 10);
  t.paint.setView(new THREE.Vector3(24, 8, 4));
  t.paint.flush(0);
  const wetReady = d.slots.filter(p => p && p.ready && !p.needsClear && p.wetUntil > 0);
  assert.equal(wetReady.length, 4, '4 wet ready slots should be resident');

  let dryDraws = 0, dryScissor = null, dryIndexCount = 0;
  const origRender = t.renderer.render;
  t.renderer.render = (scene, cam) => {
    if (scene === d._dryScene) {
      dryDraws++;
      dryScissor = d.target.scissorTest;
      dryIndexCount = d._dryGeo.drawRange.count;
    }
    return origRender(scene, cam);
  };
  t.paint.flush(0.1);
  assert.equal(dryDraws, 1, 'all wet ready slots must be dried in 1 batched draw call');
  assert.equal(dryScissor, false, 'batched Step A dry draw must run with target.scissorTest=false');
  assert.equal(dryIndexCount, 4 * 6, 'batched Step A dry draw must emit 6 indices per wet ready slot');

  // Marking one slot as needsClear excludes it from the dry batch
  wetReady[0].needsClear = true;
  dryDraws = 0; dryScissor = null; dryIndexCount = 0;
  t.paint.flush(0.1);
  t.renderer.render = origRender;
  assert.equal(dryDraws, 1);
  assert.equal(dryScissor, false);
  assert.equal(dryIndexCount, 3 * 6, 'needsClear slot must be excluded from batched Step A dry draw');
  t.paint.dispose(); t.material.dispose();
});

test('GPU #3/#4: single setRenderTarget bind across dirty slots via renderer.state.scissor without renderer.setScissor and syncs scissorTest in finally', async () => {
  const t = await setup();
  const { THREE } = t.f, d = t.detail;
  let targetBinds = 0, legacySetScissorCalls = 0;
  const stateScissors = [], stateScissorTests = [];
  t.renderer.setScissor = () => { legacySetScissorCalls++; };
  t.renderer.state = {
    scissor(v) { stateScissors.push(v.toArray()); },
    setScissorTest(b) { stateScissorTests.push(b); },
  };
  const origSetRT = t.renderer.setRenderTarget;
  t.renderer.setRenderTarget = (rt, ...rest) => {
    if (rt === d.target) targetBinds++;
    return origSetRT(rt, ...rest);
  };

  for (let tile = 0; tile < 3; tile++) t.stamp(tile * 16 + 4, (tile + 1) / 10);
  t.paint.setView(new THREE.Vector3(24, 8, 4));
  t.state.scissorTest = true;
  t.paint.flush(0);
  assert.equal(targetBinds, 1, 'must bind this.target exactly once across all dirty slots');
  assert.equal(legacySetScissorCalls, 0, 'must never call renderer.setScissor');
  assert.equal(stateScissors.length, 2, 'subsequent dirty slots must update scissor via renderer.state.scissor');
  assert.ok(stateScissors.every(s => s[2] === 256 && s[3] === 256), 'physical 256x256 tile scissor expected');
  assert.equal(stateScissorTests.at(-1), true, 'finally must sync renderer.state.setScissorTest(true)');

  // Also verify prevScissorTest=false restoration in finally
  targetBinds = 0; stateScissors.length = 0; stateScissorTests.length = 0;
  for (let tile = 0; tile < 2; tile++) t.stamp(tile * 16 + 4, (tile + 5) / 10);
  t.state.scissorTest = false;
  t.paint.flush(0);
  assert.equal(targetBinds, 1);
  assert.equal(legacySetScissorCalls, 0);
  assert.equal(stateScissorTests.at(-1), false, 'finally must sync renderer.state.setScissorTest(false)');
  t.paint.dispose(); t.material.dispose();
});

test('GPU #1 & #2: stencil skips dFdx/dFdy with zero fallback, iwGetPlaneToFace is lazy, and iwPaintLod early-outs when !iwNearActive', async () => {
  const t = await setup(), d = t.detail;
  const stencilGLSL = d.decorate('uniform sampler2D uPaint; varying vec2 vPaintUv; varying vec3 vWPos; varying vec3 vWNorm;', true);
  assert.match(stencilGLSL, /^#define IW_NATIVE_DETAIL_STENCIL\n/);
  assert.match(
    stencilGLSL,
    /#ifndef IW_NATIVE_DETAIL_STENCIL\s+vec2 baseDx=dFdx\(vPaintUv\),baseDy=dFdy\(vPaintUv\);\s+vec3 worldDx=dFdx\(vWPos\),worldDy=dFdy\(vWPos\);\s+iwPaintDx=baseDx;iwPaintDy=baseDy;\s+#else\s+iwPaintDx=vec2\(0\.0\);iwPaintDy=vec2\(0\.0\);\s+#endif/
  );
  assert.match(
    stencilGLSL,
    /#ifndef IW_NATIVE_DETAIL_STENCIL\s+iwPaintDx=vec2\(dot\(worldDx,bestU\),dot\(worldDx,bestV\)\)\*30\.0\/1024\.0;\s+iwPaintDy=vec2\(dot\(worldDy,bestU\),dot\(worldDy,bestV\)\)\*30\.0\/1024\.0;\s+#endif/
  );
  assert.match(
    stencilGLSL,
    /mat2 iwGetPlaneToFace\(\)\{\s*if\(!iwDetailActive\)return mat2\(1\.0\);/
  );
  assert.match(
    stencilGLSL,
    /if\(lod>=1\.5\)\{\s*if\(!iwNearActive\)return vec4\(0\.0\);/
  );
  t.paint.dispose(); t.material.dispose();
});

test('native detail flush restores previous RT scissorTest without clobbering it with canvas scissorTest', async () => {
  const t = await setup();
  const { THREE } = t.f;
  const previousRt = { scissorTest: true };
  let stateScissorTest = true;
  t.state.target = previousRt;
  t.state.scissorTest = false;
  t.renderer.state = {
    scissor() {},
    setScissorTest(v) { stateScissorTest = v; },
  };
  const origSetRT = t.renderer.setRenderTarget;
  t.renderer.setRenderTarget = (rt, ...rest) => {
    const out = origSetRT(rt, ...rest);
    if (rt === previousRt) stateScissorTest = rt.scissorTest;
    return out;
  };
  t.stamp(4, 0.2);
  t.paint.setView(new THREE.Vector3(4, 8, 4));
  t.paint.flush(0);
  assert.equal(stateScissorTest, true, 'GL SCISSOR_TEST must match previous.scissorTest (true), not canvas scissorTest (false)');
  assert.equal(t.state.scissorTest, false, 'default framebuffer scissorTest remains false');
  t.paint.dispose(); t.material.dispose();
});

test('vertexPageMask WebGL2 guard falls back cleanly on WebGL1 and iwSetPageMask early-outs on non-detail or zero-count vertices', async () => {
  const t = await setup();
  const { THREE } = t.f;
  // WebGL2 explicit true and missing capabilities (mock) both keep vertexPageMask ON
  assert.equal(t.detail.vertexPageMask, true);
  const vtx = t.detail.decoratePageMaskVertex('#include <common>\nvoid main(){vNativeDetailPlane = nativeDetailPlane;}');
  assert.match(
    vtx,
    /void iwSetPageMask\(float plane\)\{\s*vNativeMaskPlane=plane;vNativePageMask=0u;\s*if\(plane<0\.25\|\|uNativeDetailCount<=0\)return;\s*for\(int i=0;i<16;i\+\+\)/,
    'iwSetPageMask must early-return with 0u before the loop when plane < 0.25 or uNativeDetailCount <= 0'
  );

  // WebGL1 (capabilities.isWebGL2 === false) must disable vertexPageMask automatically
  const prevCaps = t.renderer.capabilities;
  t.renderer.capabilities = { isWebGL2: false };
  t.paint.dispose();
  t.material.dispose();

  const tWebGL1 = await setup();
  tWebGL1.renderer.capabilities = { isWebGL2: false };
  const NativePaintDetail = tWebGL1.detail.constructor;
  tWebGL1.detail.dispose();
  const gl1Detail = new NativePaintDetail(tWebGL1.paint);
  assert.equal(gl1Detail.vertexPageMask, false, 'WebGL1 renderer must auto-disable vertexPageMask');
  const frag = 'uniform float uInkClock; void main() { }';
  assert.doesNotMatch(gl1Detail.decorate(frag), /vNativePageMask/, 'WebGL1 fallback must omit flat uint varying');
  assert.equal(gl1Detail.decoratePageMaskVertex('void main(){}'), 'void main(){}', 'WebGL1 fallback must not inject iwSetPageMask');
  gl1Detail.dispose();

  tWebGL1.renderer.capabilities = { isWebGL2: true };
  const gl2Detail = new NativePaintDetail(tWebGL1.paint);
  assert.equal(gl2Detail.vertexPageMask, true, 'WebGL2 renderer must keep vertexPageMask enabled');
  gl2Detail.dispose();
  tWebGL1.paint.dispose();
  tWebGL1.material.dispose();
  void prevCaps;
  void THREE;
});

test('native detail finally restores previous RT scissor and scissorTest after direct renderer.state.scissor mutations even when default scissorTest differs', async () => {
  const t = await setup();
  const { THREE } = t.f, d = t.detail;
  const prevScissor = new THREE.Vector4(10, 20, 300, 400);
  const previousRt = { scissorTest: true, scissor: prevScissor };
  const stateScissorLog = [];
  const stateScissorTestLog = [];
  t.state.target = previousRt;
  t.state.scissorTest = false;
  t.renderer.state = {
    scissor(v) { stateScissorLog.push(Array.from(v.toArray())); },
    setScissorTest(v) { stateScissorTestLog.push(v); },
  };
  const origSetRT = t.renderer.setRenderTarget;
  t.renderer.setRenderTarget = (rt, ...rest) => {
    if (rt === d.target) t.state.scissorTest = d.target.scissorTest;
    return origSetRT(rt, ...rest);
  };
  const origSetScissorTest = t.renderer.setScissorTest;
  t.renderer.setScissorTest = (v) => {
    origSetScissorTest(v);
    // Simulate Three.js WebGLRenderer.setScissorTest forwarding to state.setScissorTest
    t.renderer.state.setScissorTest(v);
  };

  for (let tile = 0; tile < 3; tile++) t.stamp(tile * 16 + 4, (tile + 1) / 10);
  t.paint.setView(new THREE.Vector3(24, 8, 4));
  t.paint.flush(0);

  assert.equal(t.state.target, previousRt);
  assert.equal(t.state.scissorTest, false, 'default framebuffer scissorTest must be restored to false');
  assert.equal(stateScissorTestLog.at(-1), true, 'final GL state SCISSOR_TEST must match previousRt.scissorTest (true)');
  assert.deepEqual(stateScissorLog.at(-1), [10, 20, 300, 400], 'final GL state scissor rect must match previousRt.scissor');
  t.paint.dispose();
  t.material.dispose();
});

test('the flat page mask asks for the first provoking vertex only where the browser offers it',async()=>{
 const t=await setup(),D=t.detail.constructor;
 assert.equal(t.detail.firstProvokingVertex,false,'a browser without the extension keeps the default');
 const calls=[],ext={FIRST_VERTEX_CONVENTION_WEBGL:0x8E4D,provokingVertexWEBGL:v=>calls.push(v)};
 t.renderer.getContext=()=>({getExtension:n=>n==='WEBGL_provoking_vertex'?ext:null});
 const d=new D(t.paint);
 assert.equal(d.firstProvokingVertex,true);assert.deepEqual(calls,[0x8E4D]);
 d.dispose?.();t.paint.dispose();t.material.dispose();
});

test('ordered native detail replays only authored rectangles, in emission order after a shadowed or partial older write',async()=>{
  const t=await setup(0,true), {paint,detail,f}=t;
  const point=(x,z=4)=>new f.THREE.Vector3(x,0,z);
  const send=(team,clock,x,r=.7)=>paint.splat(point(x),r,team,
    { seed:.31, instant:true, __netOrder:{clock,peer:'owner-'+team,seq:clock,epoch:'paint-test'} });
  const basePush=paint._pushQuad, authored=[];
  paint._pushQuad=function(face,u0,u1,v0,v1,...args){
    const before=this.quads;
    const result=basePush.call(this,face,u0,u1,v0,v1,...args);
    if(this.quads===before+1){
      const pad=(face.atlas.pad-.5)/face.atlas.ppm;
      authored.push([face,Math.max(-pad,u0),Math.min(face.su+pad,u1),Math.max(-pad,v0),Math.min(face.sv+pad,v1),...args]);
    }
    return result;
  };
  f.G.netm={applying:true};
  f.context.document={hidden:false};
  const observe=(page)=>{
    const rows=[], oldPush=detail.sink._pushQuad;
    detail.sink._pushQuad=(...row)=>rows.push(row);
    try { for(const record of page.records.values())detail._emitRecord(record); }
    finally {detail.sink._pushQuad=oldPush;}
    return rows;
  };
  const cells=()=>Array.from(paint.grid);
  try{
    send(1,30,4);
    const first=authored.length, before=cells();
    assert.ok(first>0&&before.includes(2));
    send(0,10,4);
    assert.equal(authored.length,first,'rejected opposite-body cells produce no ordered rectangle');
    assert.deepEqual(cells(),before);
    send(0,20,3.5);
    assert.ok(authored.length>first,'the older partial overlap keeps only its separately owned ink');
    assert.ok(cells().some((v,i)=>v===1&&before[i]===0));
    const page=[...detail.pages.values()][0];
    assert.ok(page && detail.pages.size===1);
    assert.deepEqual(observe(page),authored,'the fine stream preserves final masks and exact draw arguments');
    const beforeFlush=cells();
    paint.setView(point(4));paint.flush(0);
    assert.equal(page.ready,true);
    assert.deepEqual(cells(),beforeFlush,'no ownership mutation or double-credit during presentation');
    const history=authored.slice();
    f.context.document.hidden=true;
    send(0,40,4);assert.deepEqual(authored,history,'a hidden stamp is not submitted');
    assert.deepEqual(observe(page),history,'the fine atlas also has not received the hidden stamp');
    f.context.document.hidden=false;
    send(1,50,4);paint.flush(0);
    assert.ok(authored.length>history.length);
    assert.deepEqual(observe(page),authored,'resumed writes keep their actual draw order rather than packet arrival');
    assert.deepEqual(observe(page).slice(0,history.length),history,'earlier approved ink is not reclipped to live owners at replay');
    for(let i=1;i<24;i++)paint.splat(point(i*16+4),1,1,{instant:true,seed:.3,cosmetic:true});
    paint.setView(point(310));paint.flush(0);
    assert.equal(page.slot,-1);
    paint.setView(point(4));paint.flush(0);
    assert.ok(page.slot>=0&&page.ready,'readmitted frame reconstructs all authorised history');
    assert.deepEqual(observe(page),authored.filter(q=>q[0]===history[0][0]),'the original detail tile still receives exact commands');
    paint.clear();assert.equal(detail._authoredQuads,0);assert.equal(detail.pages.size,0);
  }finally{
    f.G.netm=null;delete f.context.document;paint.dispose();t.material.dispose();
  }
});

test('an over-budget ordered page stays coarse while other pages and owned turf remain valid',async()=>{
  const t=await setup(0,true),{paint,detail,f}=t;
  const point=x=>new f.THREE.Vector3(x,0,4);
  try{
    f.G.netm={applying:true};
    const stamp=x=>paint.splat(point(x),.5,0,{cosmetic:true,seed:.7,instant:true});
    stamp(20);stamp(4);
    const [other,page]=detail.pages.values();
    assert.ok(other&&page&&other!==page);
    paint.setView(point(4));paint.flush(0);
    assert.ok(other.ready&&page.ready,'both neighbours were published before overload');
    const face=paint.level.faces.find(f=>f.bounds[0][0]===0);
    const held=detail._authoredQuads;
    paint._pushQuad(face,face.su+10,face.su+11,1,2,4,4,0,.5,0,.3,0,0,0,0,3,1,0);
    assert.equal(detail._authoredQuads,held,'a completely clipped-out write never enters fine history');
    for(let i=0;i<1100;i++)stamp(4);
    const before=Array.from(paint.grid);
    paint.setView(point(4));paint.flush(0);
    assert.equal(page.incomplete,true);assert.equal(page.ready,false);
    assert.equal(page.records.size+page.pending.size,0);
    assert.ok(other.ready);
    assert.deepEqual(Array.from(paint.grid),before);
    assert.equal(detail._authoredQuads,other.authoredCount);
  }finally{ f.G.netm=null;paint.dispose();t.material.dispose(); }
});

test('a resident ordered tile retains fine ink after trimming already submitted records, but cannot replay partial history after eviction',async()=>{
  const t=await setup(0,true),{paint,detail,f}=t;
  const point=x=>new f.THREE.Vector3(x,0,4);
  try {
    f.G.netm={applying:true};
    const stamp=x=>paint.splat(point(x),.5,0,{cosmetic:true,seed:.7,instant:true});
    paint.setView(point(4));stamp(4);paint.flush(0);
    const page=detail.slots.find(Boolean);
    for(let i=0;i<1050;i++){
      stamp(4);
      if(i%20===0)paint.flush(0);
    }
    paint.flush(0);
    assert.ok(page.ready&&!page.incomplete&&page.hasDroppedRecords);
    assert.ok(page.authoredCount<=1024);
    for(let i=1;i<24;i++)stamp(i*16+4);
    paint.setView(point(330));paint.flush(0);
    assert.ok(page.incomplete&&page.slot<0&&!page.ready);
    assert.equal(page.authoredCount,0);
    paint.setView(point(4));paint.flush(0);
    assert.equal(page.slot,-1);
  } finally { f.G.netm=null;paint.dispose();t.material.dispose(); }
});
