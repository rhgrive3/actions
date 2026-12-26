import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecoveryFixture } from './native-world-recovery-fixture.mjs';

const rejected = async (p, pattern) => await assert.rejects(p, e => pattern.test(e.message));
const candidate = id => ({ id, name: id });
const defer = () => { let release; return {promise: new Promise(r => { release = r; }),release}; };
async function fixture() {
  const canvas = new EventTarget();
  let lost = false, loads = 0, paints = 0, hold, fail = false;
  const gl = { isContextLost: () => lost };
  const f = await createRecoveryFixture({}, { modify({G,mock,game}) {
    Object.assign(G.renderer, {properties: {}, domElement: canvas, getContext: () => gl,
      compileAsync(scene) {
        if (!scene?.world) return Promise.resolve();
        paints++;
        if (hold) { const gate=hold; hold=null;gate.enter.release();return gate.open.promise; }
        return Promise.resolve();
      }});
    G.game=game;game.R={renderer:G.renderer,_contextLostInMatch:false};
    const baseLoad = mock.loadNativeData;
    mock.loadNativeData = (...args) => { loads++; if (fail) throw Error('synthetic load failure'); return baseLoad(...args); };
    const Paint = mock.PaintSystem;
    mock.PaintSystem = class extends Paint { constructor(...args) { super(...args); this.scene.world = true; } };
  } });
  return {
    ...f,
    get loads() { return loads; }, get paints() { return paints; },
    get lost() { return lost; }, failure() {fail=true;},
    get gl() {return gl;},
    build(id, current=()=>true) { return f.build(f.game,candidate(id),current); },
    waitPaint() { return hold={enter:defer(),open:defer()}; },
    lose() { lost=true;canvas.dispatchEvent(new Event('webglcontextlost')); },
    restore() { lost=false;f.G.renderer.properties={}; },
  };
}

test('commit receipts remain valid on ordinary frames and are stale after restoring the same WebGL object', async () => {
  const f = await fixture();
  await f.build('stage');
  const active = f.game.nativeWorld, level = f.G.level;
  assert.equal(f.needsGpuRebuild(f.game),false);
  assert.equal(f.paints,1);
  f.lose(); assert.equal(f.needsGpuRebuild(f.game),true);
  f.restore(); assert.equal(f.gl,f.G.renderer.getContext());
  assert.equal(f.needsGpuRebuild(f.game),true);
  assert.equal(f.G.level,level);
  await f.build('stage');
  assert.equal(active.disposed,true);
  assert.notEqual(f.G.level,level);
  assert.equal(f.needsGpuRebuild(f.game),false);
  assert.equal(f.paints,2,'old context cannot supply the paint shader warm');
  assert.equal(f.loads,2);
});

test('a second browser context loss while rebuilding cannot leave shader warm or publication pending', async () => {
  const f = await fixture();
  await f.build('stage');
  f.lose(); f.restore();
  const old = f.game.nativeWorld, gate=f.waitPaint();
  const pending = f.build('stage');
  await gate.enter.promise;
  f.lose();
  await rejected(pending,/graphics were interrupted/);
  assert.equal(f.game._nativeBuildPromise,null);
  assert.equal(f.game.nativeWorld,old);
  assert.equal(f.needsGpuRebuild(f.game),true);
  assert.equal(f.game.frozen,true,'the expired stage cannot be returned to the game');
  assert.equal(f.counters.dialog,1);
  assert.equal(f.counters.newPaint,1);
  gate.open.release();
});

test('superseded warm cannot stamp or freeze a newer native build', async () => {
  const f=await fixture();
  await f.build('stage');
  f.lose();f.restore();
  let current=true;
  const gate=f.waitPaint();
  const old=f.build('stage',()=>current);
  await gate.enter.promise;
  current=false;
  await Promise.all([old,f.build('next')]);
  assert.equal(f.game.layoutId,'next');
  assert.equal(f.needsGpuRebuild(f.game),false);
  assert.equal(f.game._nativeWorldRecoveryFatal,undefined);
  assert.equal(f.counters.newPaint,2,'one superseded paint and one old-world paint retired');
  gate.open.release();
  await Promise.resolve();
  assert.equal(f.game.layoutId,'next');
});

test('lost or failed recovery cannot activate an expired world as a valid stage', async () => {
  for (const lost of [true,false]) {
    const f = await fixture();
    await f.build('stage');
    const old=f.game.nativeWorld, paint=f.G.paint;
    f.lose();
    if(!lost){ f.restore(); f.failure(); }
    await rejected(f.build('stage'),lost?/renderer changed/:/synthetic load failure/);
    assert.equal(f.game.nativeWorld,old);
    assert.equal(f.G.paint,paint);
    assert.equal(f.needsGpuRebuild(f.game),true);
    assert.equal(f.game.frozen,true);
    assert.equal(f.counters.dialog,1);
    assert.equal(f.loads,lost?1:2);
  }
});

test('accepted background recovery detaches only old draw roots, preserves result ownership and blocks partial quality publication', async () => {
  const f=await fixture();
  await f.build('stage');
  const old=f.game.nativeWorld, ink=f.game.levelMesh, level=f.G.level, paint=f.G.paint;
  const result={token:'exact-result'};
  const match=f.G.match=f.game.match={state:'results',result};
  const other={name:'environment'};
  f.scene.add(other);
  assert.ok(f.scene.items.has(old.display.group)&&f.scene.items.has(ink));
  f.lose(); f.restore();
  assert.equal(f.scene.items.has(old.display.group),false);
  assert.equal(f.scene.items.has(ink),false);
  assert.equal(f.scene.items.has(other),true);
  assert.equal(old.disposed,false);
  assert.equal(f.G.level,level);
  assert.equal(f.G.paint,paint);
  assert.equal(f.game.match,match);
  assert.equal(f.game.match.result,result);
  assert.throws(()=>old.replaceDisplay({group:{},currentTextures:()=>new Map()}),/expired native stage/);
  await f.build('stage');
  assert.ok(f.scene.items.has(f.game.levelMesh));
  assert.ok(f.scene.items.has(f.game.nativeWorld.display.group));
});

test('a match that rebuilt its graphics after a live loss may put its display back', async () => {
  const f=await fixture();
  await f.build('stage');
  const world=f.game.nativeWorld,next=()=>({group:{name:'reloaded'},currentTextures:()=>new Map()});
  f.game.R._contextLostInMatch=true;
  f.lose(); f.restore();
  assert.throws(()=>world.replaceDisplay(next()),/expired native stage/);
  world.contextResumed();
  const display=next();
  world.replaceDisplay(display);
  assert.equal(world.display,display);
  assert.ok(f.scene.items.has(display.group));
});

test('live terminal loss does not change the existing stage/ownership policy', async () => {
  const f=await fixture();
  await f.build('stage');
  const old=f.game.nativeWorld, ink=f.game.levelMesh;
  f.game.R._contextLostInMatch=true;
  f.lose();
  assert.equal(f.scene.items.has(old.display.group),true);
  assert.equal(f.scene.items.has(ink),true);
  assert.equal(old.disposed,false);
});
