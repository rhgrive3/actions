import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const extraExports=`
export { warmFirstUseMatchPrograms } from './patches/local-quality/match-load-shader-warm.mjs';
export { createSmoother } from './patches/splatoon3/runtime/match-smooth.mjs';
export { trackShots } from './patches/splatoon3/runtime/match-bridge.mjs';
export { spawnFizzySplashes, spawnTorpedoSplashes, stepTorpedoSplashes } from './patches/splatoon3/runtime/torpedo-splashes.mjs';
export { snapshotFlyingEffects, retireWorkerFlyingEffects } from './patches/splatoon3/runtime/match-flying-view.mjs';
export { prepareWorkerDetachedSplashes } from './patches/splatoon3/runtime/match-detached-splashes.mjs';
`;

async function make() {
  const f=await fixture({fullRuntime:true,productionComposition:true,realProjectiles:true,extraExports});
  const {G,THREE:T}=f,a=f.make(),b=f.make(),p=G.projectiles;
  G.scene=new T.Scene();G.actors=[a,b];G.time=0;
  a.weapon={...a.weapon,sub:'fizzy'};b.weapon={...b.weapon,sub:'torpedo'};
  G.teamColors=[new T.Color('#f37f28'),new T.Color('#246ec7')];
  a.pos.set(0,3,0);b.pos.set(30,3,0);b.team=1;
  for(const {character} of G.actors)character.root=new T.Object3D();
  G.physics.segment=(_from,_to,hit)=>{hit.hit=false;return hit;};
  const match=G.match={state:'init',mode:'turf',actors:G.actors,playing:()=>true,time:180};
  return {f,G,T,a,b,p,match};
}
function begin({f,a,b,p,G}) {
  const fizzy=p.throwBomb(a),torpedo=p.throwBomb(b);
  torpedo.chasedTarget=a;
  f.spawnFizzySplashes({THREE:f.THREE,G},p,fizzy,fizzy.pos,0);
  f.spawnTorpedoSplashes({THREE:f.THREE,G},p,torpedo,torpedo.pos);
  return p._s3TorpedoSplashes;
}
function step({f,p,G,T},count) {
  for(let i=0;i<count;i++)
    f.stepTorpedoSplashes({G,THREE:T,Hit:f.Hit},p,1/60,()=>{});
}
function matrix(mesh,i,T){const m=new T.Matrix4();mesh.getMatrixAt(i,m);return Array.from(m.elements.slice(12,15));}
function tint(mesh,i,T){const c=new T.Color();mesh.getColorAt(i,c);return [c.r,c.g,c.b];}

test('real detached Fizzy and Torpedo instances use Worker packet positions and colors, not page gameplay',async()=>{
  const w=await make(),page=await make(),{f,p}=w,P=page.p,T=page.T;
  const idOf=f.trackShots(p), history=page.f.createSmoother(page.match,P);
  const mesh=page.f.prepareWorkerDetachedSplashes(T,page.G,page.match);
  assert.ok(mesh?.isInstancedMesh&&mesh.instanceColor);assert.equal(mesh.count,0);
  assert.equal(f.snapshotFlyingEffects(p,idOf),undefined);
  history.record(0);
  const drops=begin(w),direct=w.G.scene.getObjectByName(mesh.name);
  assert.equal(drops.length,14);assert.equal(direct.count,14);
  const sourceBirth=Array.from({length:14},(_,i)=>matrix(direct,i,w.T));
  step(w,5); // born at tick 3, so an ACK covering tick 8 batched their first five updates
  const receipt=f.snapshotFlyingEffects(p,idOf)?.detached;
  assert.ok(receipt,'detached children must travel in the Worker receipt');
  assert.equal(receipt.length*receipt.BYTES_PER_ELEMENT,616);
  const wire=structuredClone(receipt,{transfer:[receipt.buffer]});
  assert.equal(receipt.byteLength,0,'receipt transfer must not retain the worker buffer');
  const authoritative=drops.map(d=>d.pos.toArray().map(Math.fround));
  history.record(8,wire);
  history.draw(2);assert.equal(mesh.count,0,'historical time before birth is hidden');
  history.draw(4);assert.equal(mesh.count,14);
  for(let i=0;i<14;i++)assert.deepEqual(matrix(mesh,i,T),sourceBirth[i],'birth location from authority');
  history.draw(6);
  for(let i=0;i<14;i++)for(let axis=0;axis<3;axis++)
    assert.ok(Math.abs(matrix(mesh,i,T)[axis]-(sourceBirth[i][axis]+.4*(authoritative[i][axis]-sourceBirth[i][axis])))<4e-6);
  history.draw(9);
  for(let i=0;i<14;i++){
    assert.deepEqual(matrix(mesh,i,T),Array.from(authoritative[i]));
    assert.deepEqual(tint(mesh,i,T),tint(direct,i,w.T));
  }
  assert.equal(P._s3TorpedoSplashes,undefined);assert.equal(P.list.length+P.bombs.length,0);
  assert.equal(page.G.scene.children.filter(x=>x.name===mesh.name).length,1);
  // The first child hits geometry during the next real native contact step.
  const at=drops[0].pos.clone();
  w.G.physics.segment=(from,_to,hit)=>{
    hit.hit=from.distanceToSquared(at)<1e-14;
    if(hit.hit){hit.point.copy(from);hit.normal.set(0,1,0);hit.dist=0;}
    return hit;
  };
  step(w,1);assert.equal(drops.length,13);
  const latest=structuredClone(f.snapshotFlyingEffects(p,idOf).detached);
  history.record(9,latest);
  history.draw(9); // still showing tick 8, but the confirmed dead child must be gone.
  assert.equal(mesh.count,13);
  assert.deepEqual(matrix(mesh,0,T),Array.from(authoritative[1]));
});

test('detached mesh is scoped to the warmed Match and old disposal never retires its replacement',async()=>{
  const page=await make(),{f,T,p,G,match}=page;
  const slots=new Set(),subscribe=(name,cb)=>{assert.equal(name,'match:dispose');slots.add(cb);return()=>slots.delete(cb);};
  const mesh=f.prepareWorkerDetachedSplashes(T,G,match,subscribe);
  assert.ok(mesh?.isInstancedMesh);assert.equal(slots.size,1);
  assert.equal(f.prepareWorkerDetachedSplashes(T,G,match,subscribe),mesh);
  let release=0;mesh.geometry.addEventListener('dispose',()=>release++);
  mesh.material.addEventListener('dispose',()=>release++);
  const next=G.match={...match};const other=f.prepareWorkerDetachedSplashes(T,G,next,subscribe);
  assert.ok(other&&other!==mesh);assert.equal(slots.size,2);
  f.retireWorkerFlyingEffects(p,match);
  assert.equal(release,2);assert.equal(mesh.parent,null);assert.equal(other.parent,G.scene);
  for(const cb of slots)cb({match});
  assert.equal(other.parent,G.scene);
  for(const cb of slots)cb({match:next});
  assert.equal(other.parent,null);assert.equal(slots.size,0);
  G.match={...match,state:'playing'};
  assert.equal(f.prepareWorkerDetachedSplashes(T,G,G.match,subscribe),undefined,'never allocate first-use shader geometry mid-match');
  G.match={...match,actors:[{weapon:{sub:'beakon'}}]};
  assert.equal(f.prepareWorkerDetachedSplashes(T,G,G.match,subscribe),undefined,'unrelated rosters never allocate a pool');
});

test('startup warm skipped in a hidden tab never creates a cold drawing during the match',async()=>{
  const page=await make(),{f,T,p,G,match}=page;
  let links=0;
  const document={visibilityState:'hidden'};
  G.renderer={domElement:{ownerDocument:document},compileAsync(){links++;return Promise.resolve();},setRenderTarget(){}};
  const game={match,matchWorkerAdmission:'worker'};
  await f.warmFirstUseMatchPrograms(game,match,{current:()=>true},G,T);
  assert.equal(G.scene.children.length,0);
  document.visibilityState='visible';match.state='playing';
  const history=f.createSmoother(match,p),frames=new Float32Array(11);new Uint32Array(frames.buffer)[0]=1;
  history.record(1,frames);history.draw(2);
  assert.equal(G.scene.children.length,0);
  assert.equal(links,0);
});
