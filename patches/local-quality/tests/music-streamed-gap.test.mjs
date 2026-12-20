import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { idleFixture, audioFixture } from './idle-fixture.mjs';

async function rig({ pending = false, streamed = true } = {}) {
  const f = audioFixture(), media = [], listeners = new Map();
  const document = { hidden: false, hasFocus: () => true,
    addEventListener(type, fn) { listeners.set(type, fn); }, removeEventListener() {} };
  class Audio {
    constructor() { Object.assign(this, { currentTime: 0, src: '', paused: true, ended: false, error: null, events: new Map() }); media.push(this); }
    addEventListener(type, fn) { this.events.set(type, fn); }
    removeEventListener(type, fn) { assert.equal(this.events.get(type), fn); this.events.delete(type); }
    play() { this.paused = false; return pending ? new Promise(() => {}) : Promise.resolve(); }
    pause() { this.paused = true; }
    removeAttribute(name) { assert.equal(name, 'src'); this.src = ''; }
    load() {}
  }
  // The shared source fixture intentionally stops before later build adapters.
  // Exercise the complete production music owner here, while leaving an
  // already-built site untouched when CI supplies INKWAVE_IDLE_BUILD.
  const transform = (rel, code) => !process.env.INKWAVE_IDLE_BUILD && rel === 'src/audio/music.js'
    ? adaptBuildSource(rel, fs.readFileSync(new URL('../../../inkwave-public/src/audio/music.js', import.meta.url), 'utf8'))
    : code;
  const api = await idleFixture({ transform, globals: { ...f.globals, ...(streamed ? { Audio } : {}), window: {}, document, addEventListener() {}, removeEventListener() {} } });
  const music = new api.MusicEngine(); music._init(f.ctx, f.ctx.createGain()); music.play(streamed ? 'battle' : 'title', { fade: 0 });
  // Constructor names are minified in production; check the actual media owner.
  assert.equal(music.current.element instanceof Audio, streamed);
  music._tick();
  return { ...f, music, media, document, listeners, gap(seconds) { f.ctx.currentTime += seconds; music._tick(); } };
}

for (const pending of [false, true]) test(`streamed music retains its element across foreground scheduler gaps (pending=${pending})`, async () => {
  const f = await rig({ pending });
  try {
    const player = f.music.current, element = player.element; element.currentTime = 17.25;
    for (const seconds of [.025, .25, .250001, 2.3, .025]) {
      f.gap(seconds);
      assert.ok(f.music.current === player); assert.equal(player.disposed, false);
      assert.equal(element.currentTime, 17.25); assert.equal(f.media.length, 1);
      assert.equal(f.music._platformMusic.restarts, 0);
    }
    assert.equal(f.music._fileRetryCount, 0);
    f.music.setMusicEnabled(false); assert.equal(f.music.current, null);
    f.music.setMusicEnabled(true); assert.equal(f.media.length, 2);
    const failed = f.music.current; failed.element.events.get('error')();
    assert.equal(failed.failed, true); assert.equal(f.music._fileRetryCount, 1);
  } finally { f.music.dispose(); }
});

for (const state of ['paused', 'ended', 'error']) test(`streamed ${state} state does not bypass existing gap recovery`, async () => {
  const f = await rig();
  try {
    const old = f.music.current; old.element[state] = state === 'error' ? { code: 3 } : true;
    f.gap(1); assert.notEqual(f.music.current, old); assert.equal(old.disposed, true);
    assert.equal(f.music._platformMusic.restarts, 1);
  } finally { f.music.dispose(); }
});

test('streamed clock rollback still rebases playback', async () => {
  const f = await rig();
  try {
    f.gap(.1); const old = f.music.current;
    f.ctx.currentTime = 0; f.music._tick();
    assert.notEqual(f.music.current, old); assert.equal(old.disposed, true);
    assert.equal(f.music._platformMusic.restarts, 1);
  } finally { f.music.dispose(); }
});

test('explicit hidden/resume lifecycle still rebases a streamed track', async () => {
  const f = await rig();
  try {
    const old = f.music.current;
    f.document.hidden = true; f.listeners.get('visibilitychange')();
    f.gap(1); assert.equal(f.music.current, old);
    f.document.hidden = false; f.listeners.get('visibilitychange')();
    assert.notEqual(f.music.current, old); assert.equal(old.disposed, true);
    assert.equal(f.music._platformMusic.restarts, 1);
  } finally { f.music.dispose(); }
});

for (const flag of ['failed', 'disposed']) test(`streamed ${flag} owner does not bypass gap recovery`, async () => {
  const f = await rig();
  try {
    const old = f.music.current; old[flag] = true;
    f.gap(1); assert.notEqual(f.music.current, old);
    assert.equal(f.music._platformMusic.restarts, 1);
    // Restore the artificial disposed flag so the fixture's old resources close.
    if (flag === 'disposed') { old.disposed = false; old.dispose(); }
  } finally { f.music.dispose(); }
});

test('native synthesized player is not restarted by foreground scheduler gaps', async () => {
  const f = await rig({ streamed: false });
  try {
    const old = f.music.current; assert.equal(old.element, undefined);
    // Every tick of a starved main thread (frames >250 ms) used to replay the song from bar 0.
    for (const seconds of [.025, .25, .250001, 1, 2.3, .3, .3, .3]) {
      f.gap(seconds);
      assert.ok(f.music.current === old); assert.equal(old.disposed, false);
      assert.equal(f.music._platformMusic.restarts, 0);
    }
  } finally { f.music.dispose(); }
});

test('native synthesized player still rebases on clock rollback and hidden/resume', async () => {
  const f = await rig({ streamed: false });
  try {
    f.gap(.1); const old = f.music.current;
    f.ctx.currentTime = 0; f.music._tick();
    assert.notEqual(f.music.current, old); assert.equal(old.disposed, true);
    assert.equal(f.music._platformMusic.restarts, 1);
    const hidden = f.music.current;
    f.document.hidden = true; f.listeners.get('visibilitychange')();
    f.gap(1); assert.equal(f.music.current, hidden);
    f.document.hidden = false; f.listeners.get('visibilitychange')();
    assert.notEqual(f.music.current, hidden); assert.equal(hidden.disposed, true);
    assert.equal(f.music._platformMusic.restarts, 2);
  } finally { f.music.dispose(); }
});

for (const pending of [false,true]) test(`primed battle survives procedural menu rebase pending=${pending}`,async()=>{
 const f=await rig({pending});try{
 f.music.play('menu',{fade:0});f.music.preloadFile('battle',{prime:true});
 const preload=f.music._preloadedFile, player=preload.player, menu=f.music.current;
 f.gap(4.15);assert.ok(f.music._preloadedFile===preload);assert.equal(player.disposed,false);
 assert.equal(f.music.current,menu);assert.equal(f.music._platformMusic.restarts,0);
 f.music.stop(.3);f.music.preloadFile('battle',{prime:true});f.music.play('opening',{fade:0});f.gap(1);
 assert.ok(f.music._preloadedFile===preload);f.music.play('battle',{fade:0});
 assert.equal(f.music.current,player);assert.equal(f.music._preloadedFile,null);
 }finally{f.music.dispose()}
});
for(const action of ['explicit-menu','hidden-resume','rollback']) test(`preload is not protected on ${action}`,async()=>{
 const f=await rig();try{
 f.music.play('menu',{fade:0});f.music.preloadFile('battle',{prime:true});const p=f.music._preloadedFile.player;
 if(action==='explicit-menu')f.music.play('menu');
 else if(action==='hidden-resume'){f.document.hidden=true;f.listeners.get('visibilitychange')();f.gap(1);f.document.hidden=false;f.listeners.get('visibilitychange')()}
 else if(action==='rollback'){f.gap(.1);f.ctx.currentTime=0;f.music._tick()}
 assert.equal(f.music._preloadedFile,null);assert.equal(p.disposed,true);
 }finally{f.music.dispose()}
});
// A late scheduler tick never recycles the running menu song or touches the primed recording,
// whatever state that recording is in; its own error/GO handling owns recovery.
for(const state of ['failed','paused','ended','error']) test(`scheduler gap leaves menu music and primed preload alone (${state})`,async()=>{
 const f=await rig();try{
 f.music.play('menu',{fade:0});f.music.preloadFile('battle',{prime:true});
 const menu=f.music.current,preload=f.music._preloadedFile,p=preload.player;
 if(state==='failed')p.failed=true;else p.element[state]=state==='error'?{code:3}:true;
 f.gap(1);
 assert.equal(f.music.current,menu);assert.equal(menu.disposed,false);
 assert.ok(f.music._preloadedFile===preload);assert.equal(p.disposed,false);
 assert.equal(f.music._platformMusic.restarts,0);
 }finally{f.music.dispose()}
});

test('scheduler gap does not leak a preload token into a later music toggle',async()=>{
 const f=await rig();try{
 f.music.play('menu',{fade:0});f.music.preloadFile('battle',{prime:true});const p=f.music._preloadedFile.player;
 f.gap(1);assert.equal(p.disposed,false);assert.equal(f.music._platformPreloadReplay,undefined);
 f.music.setMusicEnabled(false);f.music.setMusicEnabled(true);
 assert.equal(f.music._preloadedFile,null);assert.equal(p.disposed,true);
 }finally{f.music.dispose()}
});
test('rollback replay remapped to another track drops primed battle',async()=>{
 const f=await rig();try{
 f.music.play('menu',{fade:0});f.music.preloadFile('battle',{prime:true});const p=f.music._preloadedFile.player;
 f.music.remap=track=>track==='menu'?'title':track;f.gap(.1);f.ctx.currentTime=0;f.music._tick();
 assert.equal(f.music._preloadedFile,null);assert.equal(p.disposed,true);
 assert.equal(f.music._platformPreloadReplay,undefined);
 }finally{f.music.dispose()}
});

test('stream-only BGM keeps the procedural clock parked and later synthesized music starts its normal scheduler', async () => {
  const f = await rig();
  // Native prewarm Workers exchange PCM request objects; the note clock uses
  // numeric delay/zero messages. Count and assert the actual timer protocol.
  const timers=()=>[...f.workers].filter(w=>typeof w.delay==='number');
  const clockCount=()=>timers().length+f.intervals.size;
  try {
    assert.equal(f.intervals.size, 0);
    assert.ok(timers().every(w => !w.delay), 'recorded stream does not run the 25ms note clock');
    f.music.play('title', { fade: 0 });
    assert.equal(f.music.current.element, undefined);
    assert.equal(clockCount(), 1);
    assert.ok(timers().every(w => w.delay > 0), 'procedural track starts its authoritative clock');
    f.music._pauseTimer();
    assert.equal(f.intervals.size, 0);
    assert.ok(timers().every(w => !w.delay));
    f.music._resumeTimer();
    assert.equal(clockCount(), 1);
    assert.ok(timers().every(w => w.delay > 0));
    f.music.setMusicEnabled(false);
    assert.equal(clockCount(), 0);
    f.music.setMusicEnabled(true);
    assert.equal(clockCount(), 1);
  } finally { f.music.dispose(); }
});


for (const oldResult of ['resolve', 'reject']) test(`retiring BGM rearm cannot block its replacement (${oldResult})`, async () => {
  const f = await rig();
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const interrupt = (player) => {
    const element = player.element, attempts = [];
    element.paused = true;
    element.play = () => {
      element.paused = false;
      return new Promise((resolve, reject) => attempts.push({resolve, reject}));
    };
    return attempts;
  };
  try {
    const old = f.music.current, oldAttempts = interrupt(old);
    f.music.play('battle');
    assert.equal(oldAttempts.length, 1, 'old stream really has a pending rearm');
    f.music.play('menu', {fade: 1});
    const next = f.music.current, nextAttempts = interrupt(next);
    assert.equal(old.disposed, false, 'a fading old stream can still own a pending promise');
    f.music.play('menu');
    assert.equal(nextAttempts.length, 1, 'the next stream recovers before the old promise settles');
    oldAttempts[0][oldResult](Object.assign(new Error('stale play'), {name: 'NotAllowedError'}));
    await flush();
    assert.equal(f.music.current, next);
    assert.equal(f.music._platformMusic.mediaBlocked, false, 'old errors cannot block the next stream');

    next.element.paused = true;
    f.music.play('menu');
    assert.equal(nextAttempts.length, 1, 'the old promise cannot clear the next stream’s in-flight dedupe');
    nextAttempts[0].resolve();
    await flush();
    f.music.play('menu');
    assert.equal(nextAttempts.length, 2, 'the next stream can rearm after its own attempt settles');
    nextAttempts[1].resolve();
  } finally { f.music.dispose(); }
});
