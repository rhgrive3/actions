import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {parse} from '../../loading-cache/vendor/acorn.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {
  clearResultsCanvasBackdrop,
  pausedWorldFrame,
  releaseMatchMemoryForTouchResults,
  resultsWorldSuspended,
} from '../idle-resources.mjs';
import {createPresentationClock} from '../presentation-clock.mjs';

const source = rel => adaptBuildSource(rel, fs.readFileSync(new URL('../../../inkwave-public/'+rel, import.meta.url),'utf8'));
function wipeFixture() {
  const code=source('src/ui/menu-art.js');
  const declaration=parse(code,{ecmaVersion:'latest',sourceType:'module'}).body.find(n=>n.declaration?.id?.name==='InkWipe').declaration;
  let next=0;const rafs=new Set(),timers=new Set(),clears=[];
  const context=vm.createContext({innerWidth:1194,innerHeight:834,devicePixelRatio:2,performance:{now:()=>0},
    cancelAnimationFrame:id=>rafs.delete(id),clearTimeout:id=>timers.delete(id),safeCall:fn=>fn?.(),
    requestAnimationFrame:()=>{rafs.add(++next);return next;},setTimeout:()=>{timers.add(++next);return next;},
    rng:()=>()=>.5,shade:()=>'',TAU:Math.PI*2,WIPE:{mid:380,total:1000}});
  context.createPresentationClock=()=>createPresentationClock(context);
  const Wipe=vm.runInContext('('+code.slice(declaration.start,declaration.end)+')',context);
  const owner=Object.assign(Object.create(Wipe.prototype),{
    r:null,cv:{width:1,height:1},ctx:{setTransform(){},clearRect(...args){clears.push(args);}},
    host:{classList:{add(){},remove(){}},dataset:{}},mark:{classList:{add(){},remove(){}},offsetWidth:0},
    _setupFull(){},_setupLight(){},_frame(){},
  });
  return {owner,rafs,timers,clears};
}
for(const mode of ['full','light','fade']) test(`completed/cancelled ${mode} wipe releases iPad backing storage and all callbacks`,()=>{
  const f=wipeFixture(),w=f.owner;
  for(let i=0;i<12;i++) {
    let mid=0,done=0;
    w.run({mode,onMid(){mid++;},onDone(){done++;}});
    assert.deepEqual([w.cv.width,w.cv.height],[1791,1251]);
    w._pat={};w.cancel();w.cancel();
    assert.equal(mid,1);assert.equal(done,1);
    assert.deepEqual([w.cv.width,w.cv.height],[1,1]);assert.equal(w._pat,null);
    assert.equal(f.rafs.size,0);assert.equal(f.timers.size,0);
  }
});
test('onMid or onDone may start another wipe without its canvas being cleared or parked',()=>{
  for(const callback of ['onMid','onDone']) {
    const f=wipeFixture(),w=f.owner;
    w.run({mode:'full',[callback](){w.run({mode:'light'});}});
    w.cancel();
    assert.equal(w.r.mode,'light');assert.deepEqual([w.cv.width,w.cv.height],[1791,1251]);
    if(callback==='onMid')assert.equal(f.clears.length,0);
    assert.equal(f.rafs.size,1);assert.equal(f.timers.size,1);
    w.cancel();assert.deepEqual([w.cv.width,w.cv.height],[1,1]);
  }
});

test('backgrounding a paused page releases its snapshot without RAF and recaptures on return',()=>{
  const target=()=>({events:new Map(),addEventListener(k,fn){this.events.set(k,fn);},removeEventListener(k,fn){if(this.events.get(k)===fn)this.events.delete(k);}});
  const document=target(),canvas={...target(),ownerDocument:document},G={renderer:{domElement:canvas}};
  let releases=0;
  const game={match:{paused:true},R:{releasePausedFrame(){releases++;}}};
  pausedWorldFrame(game,G).commit();
  for(let i=0;i<60;i++)assert.equal(pausedWorldFrame(game,G).draw,false);
  document.hidden=true;document.events.get('visibilitychange')();
  assert.equal(releases,1);assert.equal(game._pausedWorld,null);
  document.hidden=false;document.events.get('visibilitychange')();
  const frame=pausedWorldFrame(game,G);assert.equal(frame.draw,true);frame.commit();
  assert.equal(pausedWorldFrame(game,G).draw,false);
  const oldReleases=releases;
  G.renderer.domElement={...target(),ownerDocument:target()};
  pausedWorldFrame(game,G);
  assert.equal(canvas.events.size,0);assert.equal(document.events.size,0);
  assert.equal(releases,oldReleases);assert.equal(G.renderer.domElement.ownerDocument.events.size,1);
});

test('paused invalidation frees the superseded snapshot before allocating real frame targets',()=>{
  const code=source('src/main.js'), matches=[];
  const visit=node=>{
    if(!node||typeof node!=='object')return;
    if(node.type==='IfStatement'&&code.slice(node.test.start,node.test.end)==='!this._skipRender && !document.hidden')matches.push(node);
    for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
  };
  visit(parse(code,{ecmaVersion:'latest',sourceType:'module'}));
  assert.equal(matches.length,1,'one complete native render guard');
  const render=new Function('setUp','menuAttractBudget','pausedFrame','sm','document','titleDemo',code.slice(matches[0].start,matches[0].end));
  const events=[],game={R:{releasePausedFrame(){events.push('release');},render(){events.push('render');},capturePausedFrame(){events.push('capture');return true;}},showcase:{render(){}}};
  render.call(game,false,false,{paused:true,draw:true,commit(){events.push('commit');}},{},{hidden:false},{active:false,reduced:false,captured:false});
  assert.deepEqual(events,['release','render','capture','commit']);
});

test('snapshot allocation follows composer disposal, including fallback after copy failure',()=>{
  const text=fs.readFileSync(new URL('../pause-frame-retention.mjs',import.meta.url),'utf8').replace(/^import .*;\s*$/gm,'').replace('export function','function');
  const events=[];
  class Vector2{}
  class FramebufferTexture{constructor(w,h){events.push('allocate');this.image={width:w,height:h};}dispose(){events.push('dispose');}}
  class Renderer{}
  new Function('THREE','FullScreenQuad','Renderer',text+';installPausedFrameRetention(Renderer);')({Vector2,FramebufferTexture},class{},Renderer);
  const R=new Renderer();
  R.renderer={getContext:()=>({isContextLost:()=>false}),getDrawingBufferSize:v=>Object.assign(v,{x:1194,y:834}),getRenderTarget:()=>null,copyFramebufferToTexture(){events.push('copy');}};
  R.composer={renderToScreen:true,releaseInactiveTargets(){events.push('release-composer');}};
  assert.equal(R.capturePausedFrame(),true);assert.deepEqual(events,['release-composer','allocate','copy']);
  R.releasePausedFrame();events.length=0;R.renderer.copyFramebufferToTexture=()=>{throw Error('copy failed');};
  assert.equal(R.capturePausedFrame(),false);assert.equal(R._pauseSnapshot,null);
  assert.deepEqual(events,['release-composer','allocate','dispose']);
});

test('touch offline pause suspends world rendering and releases composer targets without snapshot copy',()=>{
  const canvas={addEventListener(){},removeEventListener(){}};
  const G={renderer:{domElement:canvas},mobile:{touch:true}};
  const game={match:{paused:true,attract:false,state:'intro'},mobile:{touch:true},settings:{quality:'high'}};
  const paused=pausedWorldFrame(game,G,{innerWidth:1194,innerHeight:834,devicePixelRatio:2});
  assert.deepEqual(paused,{paused:true,draw:false,suspendWorld:true});
  // Changing settings or viewport while paused on touch must not trigger a paused redraw.
  game.settings.quality='low';
  assert.deepEqual(pausedWorldFrame(game,G,{innerWidth:834,innerHeight:1194,devicePixelRatio:2}),{paused:true,draw:false,suspendWorld:true});
  // Online pause keeps live world rendering.
  G.netm={};
  assert.equal(pausedWorldFrame(game,G).paused,false);
  delete G.netm;
  // Resuming restores live rendering.
  game.match.paused=false;
  assert.deepEqual(pausedWorldFrame(game,G),{paused:false,draw:true});

  const code=source('src/main.js'), matches=[];
  const visit=node=>{
    if(!node||typeof node!=='object')return;
    if(node.type==='IfStatement'&&code.slice(node.test.start,node.test.end)==='!this._skipRender && !document.hidden')matches.push(node);
    for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
  };
  visit(parse(code,{ecmaVersion:'latest',sourceType:'module'}));
  assert.equal(matches.length,1);
  const render=new Function('setUp','menuAttractBudget','pausedFrame','sm','document','titleDemo',code.slice(matches[0].start,matches[0].end));
  const events=[], sm={enabled:true,needsUpdate:true};
  const owner={
    R:{
      composer:{renderToScreen:true,releaseInactiveTargets(){events.push('release-composer');}},
      releasePausedFrame(){events.push('release-snapshot');},
      render(){events.push('render');},
      capturePausedFrame(){events.push('capture');return true;},
      presentPausedFrame(){events.push('present');return true;},
    },
    showcase:{render(){}},
  };
  render.call(owner,false,false,{paused:true,draw:false,suspendWorld:true},sm,{hidden:false},{active:false,reduced:false,captured:false});
  assert.deepEqual(events,['release-snapshot','release-composer']);
  assert.equal(sm.needsUpdate,false);
  // Offscreen composer (renderToScreen === false) is not disposed during touch pause.
  events.length=0;
  owner.R.composer.renderToScreen=false;
  render.call(owner,false,false,{paused:true,draw:false,suspendWorld:true},sm,{hidden:false},{active:false,reduced:false,captured:false});
  assert.deepEqual(events,['release-snapshot']);
});

test('touch results suspends world rendering, releases live match GPU/RAM, and preserves styles and paint',()=>{
  // resultsWorldSuspended predicate
  assert.equal(resultsWorldSuspended({mobile:{touch:true},match:{attract:false,state:'results'}},{}),true);
  assert.equal(resultsWorldSuspended({mobile:{touch:false},match:{attract:false,state:'results'}},{}),false);
  assert.equal(resultsWorldSuspended({mobile:{touch:true},match:{attract:true,state:'results'}},{}),false);
  assert.equal(resultsWorldSuspended({mobile:{touch:true},match:{attract:false,state:'judge'}},{}),false);
  assert.equal(resultsWorldSuspended({mobile:{touch:true},match:{attract:false,state:'results'},showcase:{fullFrame:true}},{}),false);

  // releaseMatchMemoryForTouchResults no-ops on desktop and attract
  assert.equal(releaseMatchMemoryForTouchResults({mobile:{touch:false},match:{attract:false}},{}),false);
  assert.equal(releaseMatchMemoryForTouchResults({mobile:{touch:true},match:{attract:true}},{}),false);

  // releaseMatchMemoryForTouchResults frees GPU/RAM cleanly and is idempotent
  const log=[];
  const makeChar=id=>({
    root:{id},
    style:{hair:id,skin:1},
    dispose(){log.push(`char-dispose:${id}`);},
  });
  const actors=[{character:makeChar(1)},{character:makeChar(2)}];
  const match={
    attract:false,
    state:'results',
    s3FinishMapDataUrl:'data:image/png;base64,AAA',
    boss:{hp:0},
    bossMode:{dispose(){log.push('boss-dispose');}},
    actors,
  };
  const env={
    sun:{shadow:{map:{dispose(){log.push('shadow-map');}},mapPass:{dispose(){log.push('shadow-pass');}},needsUpdate:false}},
    _reflRT:{dispose(){log.push('refl-rt');}},
    _reflCam:{},
    U:{uReflOn:{value:1},uReflTex:{value:{}}},
  };
  const G={
    env,
    scene:{remove(root){log.push(`scene-remove:${root.id}`);}},
    projectiles:{clear(){log.push('proj-clear');}},
    fx:{clear(){log.push('fx-clear');}},
    paint:{clear(){log.push('paint-clear-forbidden');}},
  };
  const game={
    mobile:{touch:true},
    match,
    R:{
      releasePausedFrame(){log.push('release-snapshot');},
      composer:{renderToScreen:true,releaseInactiveTargets(){log.push('release-composer');}},
    },
  };
  assert.equal(releaseMatchMemoryForTouchResults(game,G),true);
  assert.deepEqual(log,[
    'release-snapshot',
    'release-composer',
    'shadow-map',
    'shadow-pass',
    'refl-rt',
    'proj-clear',
    'fx-clear',
    'boss-dispose',
    'scene-remove:1',
    'char-dispose:1',
    'scene-remove:2',
    'char-dispose:2',
  ]);
  assert.equal(env.sun.shadow.map,null);
  assert.equal(env.sun.shadow.mapPass,null);
  assert.equal(env.sun.shadow.needsUpdate,true);
  assert.equal(env._reflRT,null);
  assert.equal(match.s3FinishMapDataUrl,null);
  assert.equal(match.bossMode,null);
  assert.equal(match.boss,null);
  assert.deepEqual(actors[0].character.style,{hair:1,skin:1});
  assert.deepEqual(actors[1].character.style,{hair:2,skin:1});

  // Second call must not double-dispose characters or bossMode
  log.length=0;
  assert.equal(releaseMatchMemoryForTouchResults(game,G),true);
  assert.equal(log.some(e=>e.startsWith('char-dispose')||e==='boss-dispose'),false);

  // clearResultsCanvasBackdrop clears default framebuffer and restores state
  const rt={name:'offscreen'};
  let activeRT=rt, clearColor={r:0.2,g:0.3,b:0.4}, clearAlpha=0.5, cleared=[];
  const renderer={
    getContext:()=>({isContextLost:()=>false}),
    getRenderTarget:()=>activeRT,
    getActiveCubeFace:()=>0,
    getActiveMipmapLevel:()=>0,
    getClearAlpha:()=>clearAlpha,
    getClearColor:out=>out.copy(clearColor),
    setRenderTarget(t){activeRT=t;},
    setClearColor(c,a){clearColor=typeof c==='number'?{hex:c}:{r:c.r,g:c.g,b:c.b};clearAlpha=a;},
    clear(...args){cleared.push({rt:activeRT,clearColor,clearAlpha,args});},
  };
  clearResultsCanvasBackdrop(renderer);
  assert.equal(cleared.length,1);
  assert.equal(cleared[0].rt,null);
  assert.deepEqual(cleared[0].clearColor,{hex:0x12101e});
  assert.equal(cleared[0].clearAlpha,1);
  assert.equal(activeRT,rt);
  assert.deepEqual(clearColor,{r:0.2,g:0.3,b:0.4});
  assert.equal(clearAlpha,0.5);

  // _frame render block skips world render and clears backdrop when resultsSuspended is true
  const code=source('src/main.js'), matches=[];
  const visit=node=>{
    if(!node||typeof node!=='object')return;
    if(node.type==='IfStatement'&&code.slice(node.test.start,node.test.end)==='!this._skipRender && !document.hidden')matches.push(node);
    for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
  };
  visit(parse(code,{ecmaVersion:'latest',sourceType:'module'}));
  assert.equal(matches.length,1);
  const render=new Function('setUp','menuAttractBudget','pausedFrame','resultsSuspended','sm','document','titleDemo','clearResultsCanvasBackdrop','G',code.slice(matches[0].start,matches[0].end));
  const events=[], sm={enabled:true,needsUpdate:true};
  const owner={
    R:{
      composer:{renderToScreen:true,releaseInactiveTargets(){events.push('release-composer');}},
      releasePausedFrame(){events.push('release-snapshot');},
      render(){events.push('world-render');},
    },
    showcase:{mode:'results',render(){events.push('showcase-render');}},
  };
  render.call(owner,false,false,{paused:false,draw:true},true,sm,{hidden:false},{active:false,reduced:false,captured:false},()=>events.push('clear-backdrop'),{renderer:{}});
  assert.deepEqual(events,['release-snapshot','release-composer','clear-backdrop','showcase-render']);
});

test('touch showcase showResults uses game LOD, disables overlay MSAA, and paces studio shadows to 30Hz',()=>{
  const code=source('src/game/showcase.js');
  assert.match(code,/if \(\(G\.game\?\.mobile \?\? G\.mobile\)\?\.touch\) c\.setLod\?\.\('game'\);/);
  assert.match(code,/const samples = locker \? 4 : \(\(G\.game\?\.mobile \?\? G\.mobile\)\?\.touch \? 0 : \(\(G\.post\?\.q\?\.msaa \?\? 4\) > 0 \? 4 : 0\)\);/);
  assert.match(code,/if \(om === 'results' && _st\) \{\s*const n = this\._iwResultsShadowN \|\| 0;\s*this\._iwResultsShadowN = n \+ 1;\s*r\.shadowMap\.needsUpdate = n === 0 \|\| \(n & 1\) === 0 \|\| !!this\.key\?\.shadow\?\.needsUpdate;\s*\} else r\.shadowMap\.needsUpdate = true;/);
});

test('_dynRes invalidates in-flight _resolutionTrial on offline pause to prevent post-resume pumping',()=>{
  const code=source('src/main.js');
  const start=code.indexOf('  _dynRes(dt) {');
  const end=code.indexOf('\n  }\n',start);
  assert.ok(start>0&&end>start,'_dynRes method must be present in composed main.js');
  const body=code.slice(start+'  _dynRes(dt) {'.length,end);
  const run=new Function('G','document','dynamicResolutionBudget','dt',body);
  const budget=()=>({overloadFrameSeconds:1/50,headroomFrameSeconds:1/58});
  const scaleCalls=[];
  const game={
    match:{paused:true,attract:false,state:'playing'},
    settings:{quality:'high',frameRate:'60'},
    mobile:{touch:false},
    R:{dynScale:0.875,setDynamicScale(v){scaleCalls.push(v);this.dynScale=v;}},
    _nativeSlowFrames:{count:2},
    _iwWorkAcc:0.5,
    _iwWorkN:20,
    _dyn:{
      acc:1.2,n:40,t:1.2,good:0,cooldown:0,failures:0,probe:false,
      match:null,quality:'high',
      _resolutionTrial:{avg:1/30,scale:1.0},
      _trialOriginScale:1.0,
      _trialOriginAvg:1/30,
      _trialSteps:1,
      _noGainWindows:0,
      _noGainCount:0,
    },
  };
  game._dyn.match=game.match;

  // Offline pause must invalidate the in-flight resolution trial and partial window accumulators
  run.call(game,{netm:null,level:{native:false}},{hidden:false},budget,1/60);
  assert.equal(game._dyn._resolutionTrial,null,'offline pause must invalidate _resolutionTrial');
  assert.equal(game._dyn._trialOriginScale,null,'offline pause must clear _trialOriginScale');
  assert.equal(game._dyn._trialOriginAvg,null,'offline pause must clear _trialOriginAvg');
  assert.equal(game._dyn._trialSteps,0,'offline pause must reset _trialSteps');
  assert.equal(game._dyn.acc,0,'offline pause must reset partial window acc');
  assert.equal(game._dyn.n,0,'offline pause must reset partial window n');
  assert.equal(game._dyn.t,0,'offline pause must reset partial window t');
  assert.equal(game._iwWorkAcc,0,'offline pause must reset _iwWorkAcc');
  assert.equal(game._iwWorkN,0,'offline pause must reset _iwWorkN');
  assert.equal(game._nativeSlowFrames,null);
  assert.equal(scaleCalls.length,0,'offline pause must not rescale');

  // Resuming with a normal 60fps window after pause must not trigger stale trial rollback/pumping
  game.match.paused=false;
  for(let i=0;i<245;i++)run.call(game,{netm:null,level:{native:false}},{hidden:false},budget,1/60);
  assert.equal(scaleCalls.length,0,'post-resume normal frames must not evaluate a stale pre-pause trial');
  assert.equal(game.R.dynScale,0.875);

  // Online pause (G.netm truthy) must NOT clear _resolutionTrial
  const onlineTrial={avg:1/30,scale:1.0};
  game.match.paused=true;
  game._dyn._resolutionTrial=onlineTrial;
  run.call(game,{netm:{},level:{native:false}},{hidden:false},budget,1/60);
  assert.strictEqual(game._dyn._resolutionTrial,onlineTrial,'online pause keeps live _resolutionTrial intact');
});

test('clearResultsCanvasBackdrop reuses a module-scope scratch color object without per-frame allocation',()=>{
  const seenTargets=[];
  let activeColor={r:0.1,g:0.2,b:0.3}, activeAlpha=0.75;
  const renderer={
    getContext:()=>({isContextLost:()=>false}),
    getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,
    getActiveMipmapLevel:()=>0,
    getClearAlpha:()=>activeAlpha,
    getClearColor(out){
      seenTargets.push(out);
      out.copy(activeColor);
      return out;
    },
    setClearColor(c,a){
      if(typeof c!=='number')activeColor={r:c.r,g:c.g,b:c.b};
      activeAlpha=a;
    },
    clear(){},
  };
  clearResultsCanvasBackdrop(renderer);
  activeColor={r:0.8,g:0.6,b:0.4};
  activeAlpha=0.25;
  clearResultsCanvasBackdrop(renderer);
  assert.equal(seenTargets.length,2);
  assert.strictEqual(seenTargets[0],seenTargets[1],'must reuse the same scratch object across calls');
  assert.deepEqual(activeColor,{r:0.8,g:0.6,b:0.4},'must accurately restore latest clear color');
  assert.equal(activeAlpha,0.25,'must accurately restore latest clear alpha');
});
