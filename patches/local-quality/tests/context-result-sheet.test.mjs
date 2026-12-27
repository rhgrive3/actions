import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { contextResultSnapshot, ownContextResultPad, deferContextResultEnd, resumeContextResultEnd, presentResultPodium, prepareDeferredResultPodium, showCommittedContextResult, captureContextResultPresentation, commitContextResultPresentation, drawCommittedResultComposite } from '../result-continuation.mjs';
import { installRankedNetwork } from '../../splatoon3/runtime/ranked/network.mjs';
import { installGame } from '../../splatoon3/runtime/clock.mjs';
import { fixture as networkFixture } from '../../reliability/tests/controls-fixture.mjs';
import { turfPoints } from '../../splatoon3/runtime/special-paint-rate.mjs';

const root=new URL('../../../',import.meta.url);
const composed=rel=>adaptBuildSource(rel,fs.readFileSync(new URL('inkwave-public/'+rel,root),'utf8'));
function composedSelectGamepad() {
 const input=composed('src/core/input.js');
 const from=input.indexOf('const INKWAVE_JOYCON_BUTTON_COUNT'), to=input.indexOf('export class Input {',from);
 const select=input.indexOf('  selectGamepad(',to), stop=input.indexOf('  pollPad() {',select);
 assert.ok(from>=0&&to>from&&select>to&&stop>select);
 return vm.runInNewContext(input.slice(from,to)+'({'+input.slice(select,stop)+'}).selectGamepad');
}
const source=composed('src/core/renderer.js');
const methods=source.slice(source.indexOf('  _stopContextRestoreTimer() {'),source.indexOf('  setScene(scene, camera) {'));
const result={winner:1,coverage:[.006,.009]};
function runtime(state='judge', r=result, sharedG={}) {
  const m={state,mode:'turf',follower:false,local:{team:0},actors:[{team:0,isLocal:true,name:'A<',stats:{turf:101,splats:2,assists:1,deaths:0}}],result:r};
  const game={match:m,menus:{current:state==='results'?'results':null},mapDef:{name:'Museum'},palette:{names:['Alpha','Bravo']},profile:{xp:721,matches:1}};
  const doc={activeElement:null,documentElement:{lang:'ja'},hidden:false,addEventListener(){},removeEventListener(){}};
  function el(tag){return {tag,children:[],style:{},listeners:{},textContent:'',setAttribute(k,v){this[k]=v;},append(...els){for(const e of els){e.parent=this;this.children.push(e);}},appendChild(e){this.append(e);},addEventListener(k,v){this.listeners[k]=v;},remove(){if(this.parent)this.parent.children=this.parent.children.filter(e=>e!==this);},focus(){doc.activeElement=this;},get flat(){return [this.textContent,...this.children.map(e=>e.flat)].join(' ');}}}
  doc.createElement=el;doc.body=el('body');const net={departed:0,active:true,leave(){this.departed++;}};
  const G=Object.assign(sharedG,{game,match:m,net,netm:null}),timers=[], token={reloads:0};
  const C=vm.runInNewContext('class R {'+methods+'};R',{G,document:doc,showCommittedContextResult,resumeContextResultEnd,contextResultTurfPoints:turfPoints,console,
    window:{location:{reload(){token.reloads++;}}},setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){}});
  const renderer=game.R=new C();
  renderer.renderer={domElement:{},getContext:()=>({isContextLost:()=>false})};
  return {m,game,G,net,doc,renderer,timers,token,loss(){renderer._onContextLost({preventDefault(){}});},restore(){renderer._onContextRestored();}};
}
test('authoritative judged result (worker, offline, host, guest) remains readable without 3D or reload, then restores without awards or net leave',()=>{
  for(const owner of ['worker','offline','host','guest']) for(const phase of ['judge','results']){
    const f=runtime(phase);
    if(owner==='worker')f.m._simulationOwner={};
    if(owner==='host'||owner==='guest'){f.G.netm={isHost:owner==='host',match:f.m};f.m.follower=owner==='guest';}
    f.loss(); const panel=f.doc.body.children[0];
    assert.equal(panel.className,'iw-webgl-result'); assert.match(panel.flat,/0\.6%.*0\.9%/);assert.match(panel.flat,/敗北/);assert.match(panel.flat,/A<.*30p.*3.*0/);
    assert.equal(f.doc.activeElement.tag,'h1');assert.equal(f.net.departed,0);assert.equal(f.timers.length,0);
    assert.equal(f.renderer._contextLostInMatch,false);assert.equal(f.renderer._refreshContextResult(),true);assert.equal(f.doc.body.children[0],panel);
    const prior=structuredClone(f.game.profile);f.restore();assert.deepEqual(f.game.profile,prior);assert.equal(f.renderer._contextLost,false);
    assert.equal(f.doc.body.children.length,1,'the score remains visible until a replacement frame');
    f.m.state='results';f.game.menus.current='results';
    const ticket=captureContextResultPresentation(f.renderer,f.G);
    assert.equal(commitContextResultPresentation(f.renderer,f.G,f.doc,ticket),true);
    assert.equal(f.doc.body.children.length,0);
  }
});
test('guest finish does not leave the room or synthesize scoreboard; admitted final packet replaces pending sheet without a render frame',()=>{
  const f=runtime('finish',null);f.m.follower=true;f.G.netm={isHost:false,match:f.m};f.m.s3FinishCoverage=[1,0];f.loss();
  assert.equal(f.net.departed,0);assert.match(f.doc.body.flat,/判定待ち/);assert.doesNotMatch(f.doc.body.flat,/%|勝利|敗北/);
  f.m.result=result; f.m.state='judge'; f.renderer._refreshContextResult();
  assert.equal(f.doc.body.children.length,1);assert.match(f.doc.body.flat,/Bravo 0\.9%/);
});
test('solo frozen time-up can show the frozen score without a fabricated winner; stale/superseded and No Contest cannot borrow it',()=>{
  const f=runtime('finish',null); f.m.s3FinishCoverage=[.161,.100]; f.loss();assert.match(f.doc.body.flat,/16\.1%.*10\.0%/);assert.doesNotMatch(f.doc.body.flat,/勝利|敗北/);assert.equal(f.m.result,null);
  const old=f.m;f.game.match={};assert.equal(contextResultSnapshot(f.game,old,null),null);f.game.match=old;old.s3NoContest=true;assert.equal(contextResultSnapshot(f.game,old,null),null);
});
test('live loss remains terminal; no stats or synthetic result from an incomplete match',()=>{
  for(const phase of ['init','playing','finish','judge']){const f=runtime(phase,null);f.loss();assert.equal(f.renderer._contextLostInMatch,true);assert.equal(f.net.departed,1);assert.equal(f.doc.body.children[0].className,'iw-webgl-recovery');}
});
test('Ranked uses committed counts and KO (not compatibility coverage); boss uses authoritative boss win',()=>{
  const f=runtime('judge',{mode:'zones',counts:[0,37],winner:0,knockout:true,coverage:[1,.63]});f.loss();
  assert.match(f.doc.body.flat,/Alpha 0 \/ Bravo 37 \(KO\)/);assert.doesNotMatch(f.doc.body.flat,/%/);
  const b=runtime('judge',{mode:'boss',winner:0,boss:{name:'Hullbreaker',win:true}});b.loss();assert.match(b.doc.body.flat,/ボス撃破.*Hullbreaker/);
  f.m.result={mode:'zones',counts:[null,0],winner:0};assert.equal(contextResultSnapshot(f.game,f.m,null),null);
});
test('defer only 3D while context is gone; restore once if exact match+screen still own the presentation',()=>{
 const f=runtime('results');let calls=0;const draw=()=>calls++;f.loss();presentResultPodium(f.game,f.m,draw);assert.equal(calls,0);
 f.restore();prepareDeferredResultPodium(f.game.showcase,f.G);assert.equal(calls,1);assert.equal(f.game.profile.xp,721);
 for(const stale of ['match','screen']){const q=runtime('results');q.loss();presentResultPodium(q.game,q.m,draw);if(stale==='match')q.game.match={};else q.game.menus.current='lobby';q.restore();prepareDeferredResultPodium(q.game.showcase,q.G);assert.equal(calls,1);}
 presentResultPodium(f.game,f.m,draw);assert.equal(calls,2);
});
test('normal renderer event ownership and both production results publishers are composed; score flow is not reinvoked by fallback',()=>{
 const game=composed('src/main.js'); assert.match(game,/reportCommittedContextResult\(G, match, committedResultTurfPoints\)/);
 assert.equal(game.split('presentResultPodium(this, m, () => ').length-1,2);assert.match(source,/webglcontextlost', event => this\._onContextLost\(event\)/);
});
test('actual composed judge still publishes and saves the exact award once before graphics recovery (private match: zero)',async()=>{
 const src=composed('src/main.js'); const start=src.indexOf('  async _judge() {'), end=src.indexOf('\n  }',start)+4;
 for (const online of [false,true]) {
   const f=runtime('judge',{winner:0,coverage:[.008,.005]}); const g=f.game, G=f.G;
   if(online)G.netm={isHost:false,match:f.m}; G.teamHex=['#ab0','#f29'];G.teamColors=[{},{}];
   const actor=f.m.actors[0];actor.slot=0;actor.character={style:{}};actor.weaponId='shooter';f.m.local=actor;
   f.m.setState=function(s){this.state=s;f.renderer._refreshContextResult();};
   let saved=0, draws=0, menuWrites=0, received, judged;g.profile={level:1,xp:0,matches:0,wins:0,totalTurf:0};
   Object.assign(g,{rig:{overview(){}},hud:{judge:async data=>{judged=data;return{};},setVisible(){}},showcase:{showResults(){draws++;}}});
   g.menus.showResults=function(data){menuWrites++;received=data;};g.menus.show=function(name){this.current=name;};
   const ctx={G,presentResultPodium,turfPoints,WEAPONS:{},normalizeQueueProfile(){},settleProgression(){},
     PROGRESSION:{xpForLevel(){return 9999;}},turfExperience(points,won){return{total:points+(won?900:300)};},
     saveJSON(){saved++;},setTimeout(){return 1;},clearTimeout(){}};
   const judge=vm.runInNewContext('({'+src.slice(start,end)+'})._judge',ctx);f.loss();await judge.call(g);
   assert.equal(g.profile.matches,online?0:1);assert.equal(saved,online?0:1);assert.equal(received.xp.gained,online?0:930);
   assert.equal(judged.winner,0);assert.equal(received.win,true);
   assert.equal(judged.percentUnit,'points');assert.equal(received.percentUnit,'points');
   assert.deepEqual([...judged.percents],[.8,.5]);assert.deepEqual([...received.percents],[.8,.5]);
   assert.deepEqual(f.m.result,{winner:0,coverage:[.008,.005]});
   assert.equal(draws,0);assert.equal(menuWrites,1);assert.match(f.doc.body.flat,/勝利.*Alpha 0\.8% \/ Bravo 0\.5%/);
   f.restore();prepareDeferredResultPodium(g.showcase,G);assert.equal(draws,1);assert.equal(saved,online?0:1);assert.equal(menuWrites,1);
 }
});
test('modal owns all keyboard edges (including native activation) before the actual window Input handler and all pad menu edges through neutral',()=>{
 const f=runtime('results'),frames=new Map();let seq=0;
 const physical={index:0,connected:true,mapping:'standard',buttons:[{pressed:true}],axes:[0,0]};
 f.doc.defaultView={navigator:{getGamepads:()=>[physical]},
   requestAnimationFrame(fn){frames.set(++seq,fn);return seq;},cancelAnimationFrame(id){frames.delete(id);}};
 f.loss();const dialog=f.doc.body.children[0], [card]=dialog.children;
 const summary=card.children.find(e=>e.tag==='details').children[0],button=card.children.find(e=>e.tag==='button');
 dialog.querySelectorAll=()=>[summary,button]; dialog.querySelector=()=>summary;
 const inputSrc=composed('src/core/input.js'),start=inputSrc.indexOf("'keydown', (e) => {")+"'keydown', ".length;
 const keybody=inputSrc.slice(start,inputSrc.indexOf('\n    });',start)+6);
 let hidden=0;const input={keys:new Set(),pressed:new Set(),onKey(){hidden++;}};
 const globalKey=vm.runInNewContext('function get() {return '+keybody+';} get.call(input)',{input,GAME_KEYS:new Set(['Tab','Space'])});
 function dispatch(key,shiftKey=false,modal=true){
   const ev={key,code:key===' '?'Space':key,shiftKey,stopped:false,prevented:false,
     stopPropagation(){this.stopped=true;},preventDefault(){this.prevented=true;}};
   if(modal) dialog.listeners.keydown(ev);if(!ev.stopped)globalKey(ev);return ev;
 }
 assert.equal(dialog.tag,'dialog');const baseline=dispatch('Tab',false,false);assert.equal(baseline.prevented,true);assert.equal(hidden,1);
 for(const [reverse,expected] of [[false,summary],[false,button],[false,summary],[true,button],[true,summary]]){
   assert.equal(dispatch('Tab',reverse).prevented,true);assert.equal(f.doc.activeElement,expected);
 }
 for(const key of ['Enter',' ','Escape','ArrowDown']){const ev=dispatch(key);assert.equal(ev.stopped,true);assert.equal(ev.prevented,false);}
 assert.equal(hidden,1);
 let clicks=0;summary.click=()=>clicks++;
 const g=f.game;g.input={selectGamepad:composedSelectGamepad(),pad:{buttons:[{pressed:false}],axes:[0,0]},padMenuPressed:new Set(),padPressed:new Set(),padAxis:()=>0,consumePadMenuButton(){}};
 g.menus.nav=()=>hidden++;
 const Game=composedGame(f.G);Object.setPrototypeOf(g,Game.prototype);
 function held(b,edge){g.input.pad.buttons[0].pressed=b;if(edge)g.input.padMenuPressed.add(0);return g._padMenus();}
 function poll(b){
   physical.buttons[0].pressed=b;const [id,fn]=frames.entries().next().value;
   frames.delete(id);fn();
 }
 assert.equal(held(true,true),false,'the real Game entry stays blocked while its renderer is lost');
 assert.equal(g._frame(1/60),undefined);assert.equal(g.backendFrames,undefined);
 poll(true);assert.equal(clicks,0);poll(false);poll(true);poll(true);assert.equal(clicks,1);assert.equal(hidden,1);
 assert.equal(frames.size,1);const detachedPoll=frames.values().next().value;
 f.restore();assert.equal(frames.size,1);
 assert.ok(commitContextResultPresentation(f.renderer,f.G,f.doc,captureContextResultPresentation(f.renderer,f.G)));assert.equal(frames.size,0);detachedPoll();assert.equal(frames.size,0);
 held(true,true);assert.equal(hidden,1);held(false);held(true,true);assert.ok(hidden>1);
});
test('result loss sheet uses canonical pad mappings, ignores vendor-only axes, and drains held input after restore',()=>{
 const selectGamepad=composedSelectGamepad();
 const button=pressed=>({pressed,value:+pressed});
 const make=(id,index,mapping,axes)=>({id,index,connected:true,mapping,axes,buttons:Array.from({length:17},()=>button(false))});
 const setup=(initial)=>{
  const f=runtime('results'),frames=new Map();let seq=0,pads=initial,clicks=0;
  const input=f.game.input={selectGamepad,pad:selectGamepad(initial,null),padMenuPressed:new Set(),padPressed:new Set(),consumePadMenuButton(){}};
  f.doc.defaultView={navigator:{getGamepads:()=>pads},requestAnimationFrame(fn){frames.set(++seq,fn);return seq;},cancelAnimationFrame(id){frames.delete(id);}};
  f.loss();f.doc.body.children[0].querySelector=()=>({focus(){},click(){clicks++;}});
  return {...f,input,get clicks(){return clicks;},sample(next=pads){
    pads=next;const [id,fn]=frames.entries().next().value;frames.delete(id);fn();
  },useNormalPoll(){input.pad=selectGamepad(pads,input.pad);}};
 };
 const raw=make('raw',0,'',[0,0,0,0,-1,-1]);
 raw.buttons[0]=button(true);
 const f=setup([raw]);
 f.sample();assert.equal(f.clicks,0,'a press owned by the previous screen cannot open the sheet');
 raw.buttons[0]=button(false);f.sample();raw.buttons[0]=button(true);f.sample();f.sample();
 assert.equal(f.clicks,1,'unused raw axes do not block a new press or turn it into repeat');
 f.restore();assert.ok(commitContextResultPresentation(f.renderer,f.G,f.doc,captureContextResultPresentation(f.renderer,f.G)));
 f.input.padMenuPressed.add(0);f.input.padPressed.add(0);f.useNormalPoll();ownContextResultPad(f.game,f.input);
 assert.equal(f.game._iwResultPadNeutral,true);assert.equal(f.input.padMenuPressed.size,0);assert.equal(f.input.padPressed.size,0);
 raw.buttons[0]=button(false);raw.axes[0]=.6;f.useNormalPoll();ownContextResultPad(f.game,f.input);
 assert.equal(f.game._iwResultPadNeutral,true,'a real mapped stick still owns its hold');
 raw.axes[0]=0;f.useNormalPoll();ownContextResultPad(f.game,f.input);
 assert.equal(f.game._iwResultPadNeutral,false,'neutral after release ignores trailing vendor axes');

 const left=make('Joy-Con (L) Vendor: 057e Product: 2006',0,'standard',[0,0]);
 const right=make('Joy-Con (R) Vendor: 057e Product: 2007',1,'standard',[0,0]);
 const j=setup([left,right]);j.sample();left.buttons[0]=button(true);j.sample();
 assert.equal(j.clicks,0,'left raw button 0 is not composite A');
 left.buttons[0]=button(false);j.sample();right.buttons[2]=button(true);j.sample();
 assert.equal(j.clicks,1,'right raw button 2 maps to composite A');
 assert.equal(j.input.pad.buttons[0].pressed,false,'the detached dialog must not change the gameplay pair');
 right.buttons[2]=button(false);j.sample();
 const replacement=make('Joy-Con (R) Vendor: 057e Product: 2007 #replacement',1,'standard',[0,0]);
 replacement.buttons[2]=button(true);j.sample([left,replacement]);
 assert.equal(j.clicks,1,'a replacement with the same slot but a different identity must be released');
 const standard=make('normal',3,'standard',[0,0,0,0]);
 j.sample([left,replacement,standard]);standard.buttons[0]=button(true);j.sample();
 assert.equal(j.clicks,2,'canonical selection gives the full standard pad priority');
});

test('real ranked NetMatch wrapper enriches native guest result after judge notification; pending changes to counts without another frame or menu event',async()=>{
 const f=runtime('finish',null);const m=f.m;m.mode='zones';m.follower=true;
 m.ranked={winner:0,result(){return {winner:0,mode:'zones',counts:[0,37],knockout:true};}};
 class NetMatch{onMessage(_from,d){
   m.result={coverage:d.cov,winner:d.win};m.state='judge';f.renderer._refreshContextResult();
   assert.match(f.doc.body.flat,/判定待ち/);assert.doesNotMatch(f.doc.body.flat,/%|勝利/);
 }}
 installRankedNetwork({NetMatch,G:f.G,emit(){}});const nm=f.G.netm=new NetMatch();
 Object.assign(nm,{match:m,cfg:{id:'m'},s:Object.assign(f.G.net,{hostId:'host'}),isHost:false});
 f.loss();
 const previous=globalThis.document;
 try {
   globalThis.document=f.doc;
   nm.onMessage('host',{k:'res',cov:[1,.63],win:0});await Promise.resolve();
 } finally {if(previous)globalThis.document=previous;else delete globalThis.document;}
 assert.match(f.doc.body.flat,/Alpha 0 \/ Bravo 37 \(KO\)/);assert.doesNotMatch(f.doc.body.flat,/%|判定待ち/);
});
test('mounted loss dialog tolerates an absent Input owner without activation',()=>{
 const f=runtime('results');f.loss();const dialog=f.doc.body.children[0];
 let clicks=0;dialog.querySelector=()=>({focus(){},click(){clicks++;}});
 for(const input of [null,undefined]){
   f.game._iwResultPadNeutral=false;f.game._stickT=.22;
   assert.doesNotThrow(()=>ownContextResultPad(f.game,input));
   assert.equal(f.game._stickT,0);assert.equal(f.game._iwResultPadNeutral,false);
 }
 assert.equal(clicks,0);assert.equal(f.doc.body.children[0],dialog);
});


function composedGame(G) {
 const main=composed('src/main.js');
 function method(start,stop){
   const i=main.indexOf(start),j=main.indexOf(stop,i);
   assert.ok(i>=0&&j>i);return main.slice(i,j);
 }
 assert.ok(main.indexOf('installGame(Game);')>=0);
 assert.ok(main.indexOf('installPlatformGame(Game, G, globalThis, { onGameplayEvent: on });')>main.indexOf('installGame(Game);'));
 const Game=vm.runInNewContext(`class Game {
 ${method('  _padMenus(', '  _updateHud(dt) {')}
 ${method('  _beginMatchFlow() {', '  async _startMenuMatch(')}
 ${method('  _deferContextResultEnd() {', '  // the room went away')}
 _frame() { this.backendFrames=(this.backendFrames||0)+1; }
 _startAttract() { this.attractStarts=(this.attractStarts||0)+1; }
 };Game;`,{G,deferContextResultEnd,ownContextResultPad,clearTimeout(){}});
 installGame(Game);
 return Game;
}

function room(shared,state,r) {
 const f=runtime(state,r,shared.G),g=f.game;
 const s=new shared.NetSession();s.state='match';s.myId='guest';s.hostId='host';s.tr={};
 const nm=new shared.NetMatch(s,{id:'room-match',map:'reef'});
 nm.match=f.m;s.match=nm;f.m.follower=true;
 Object.assign(shared.G,{net:s,netm:nm,mode:'match'});
 Object.assign(shared.G.projectiles,{list:[],bombs:[],clouds:[],beams:[],sights:new Map()});
 Object.assign(g,{input:{exitLock(){}},showcase:{hide(){}},_fade:()=>Promise.resolve(),_playMusic(){}});
 g.menus.show=function(name){this.current=name;};
 const Game=composedGame(f.G);Object.setPrototypeOf(g,Game.prototype);
 let ends=0,leaves=0;
 const nativeEnd=s.endMatch;s.endMatch=function(){ends++;return nativeEnd.call(this);};
 s.leave=()=>{leaves++;};
 return {...f,s,nm,counts:()=>({ends,leaves})};
}
const settleRoom=()=>new Promise(resolve=>setImmediate(resolve));

test('actual composed online end packet survives context loss in finish/judge/results exactly once; wrong sender never queues',async()=>{
 const shared=await networkFixture({production:true,session:true,network:true});
 for(const state of ['finish','judge','results']){
   const f=room(shared,state,state==='finish'?null:result),g=f.game;
   const profile=structuredClone(g.profile);f.loss();
   f.s._message('intruder',{k:'end'});
   assert.equal(g._iwContextResultEnd,undefined);
   f.s._message('host',{k:'end'});const saved=g._iwContextResultEnd;
   f.s._message('host',{k:'end'});
   assert.ok(saved);assert.equal(g._iwContextResultEnd,saved);assert.equal(f.s.state,'match');
   assert.deepEqual(f.counts(),{ends:0,leaves:0});assert.equal(g.attractStarts,undefined);
   let podium=0;presentResultPodium(g,f.m,()=>podium++);
   f.restore();await settleRoom();f.restore();await settleRoom();
   assert.equal(podium,0,'going straight to the lobby does not compile a new results podium');
   assert.equal(g._iwContextResultEnd,undefined);assert.deepEqual(f.counts(),{ends:1,leaves:0});
   assert.equal(f.s.state,'lobby');assert.equal(g.menus.current,'lobby');
   assert.equal(g.attractStarts,1);assert.deepEqual(g.profile,profile);
   if (state==='finish') assert.equal(f.m.result,null,'end cannot fabricate the absent verdict');
 }
});

test('an approved end interrupted in the existing fade is preserved; replaced transport/match/host and live loss are not replayed',async()=>{
 const shared=await networkFixture({production:true,session:true,network:true});
 const f=room(shared,'results',result),g=f.game;
 let release;
 g._fade=()=>release?Promise.resolve():new Promise(resolve=>{release=resolve;});
 f.s._message('host',{k:'end'});assert.ok(release);
 f.loss();release();await settleRoom();assert.ok(g._iwContextResultEnd);
 assert.deepEqual(f.counts(),{ends:0,leaves:0});
 f.restore();await settleRoom();assert.deepEqual(f.counts(),{ends:1,leaves:0});
 for(const changed of ['transport','match','host','operation','live','native-world']){
   const q=room(shared,changed==='live'?'playing':'judge',result);
   q.loss();q.s._message('host',{k:'end'});
   if(changed==='transport')q.s.tr={};
   if(changed==='match')q.G.match=q.game.match={state:'judge',result};
   if(changed==='host')q.s.hostId='replacement';
   if(changed==='operation')q.game._beginMatchFlow();
   if(changed==='native-world')q.game._nativeWorldRecoveryFatal=true;
   q.restore();await settleRoom();
   assert.equal(q.game._iwContextResultEnd,undefined);assert.equal(q.counts().ends,0);
   assert.equal(q.counts().leaves,changed==='live'?1:0);
 }
});

test('only the current restored composite may dismiss a sheet, even with equivalent Worker retries', () => {
  const f = runtime('results');
  f.loss();
  f.restore();
  const r = f.renderer.renderer, quad = {};
  r.info = { render: { calls: 0 } };
  const sc = f.game.showcase = { r, compQuad: quad, compScene: {}, compCam: {} };
  const render = () => drawCommittedResultComposite(sc, f.G, true, () => {
    quad.onBeforeRender(r, sc.compScene, sc.compCam);
    r.info.render.calls++;
    quad.onAfterRender(r, sc.compScene, sc.compCam);
  });
  r.getRenderTarget = () => ({});
  assert.equal(render(), null);
  r.getRenderTarget = () => null;
  const first = render();
  assert.ok(first);
  assert.equal(quad.onBeforeRender, undefined);
  assert.equal(quad.onAfterRender, undefined);
  f.loss();
  f.restore();
  f.m.result = structuredClone(f.m.result);
  assert.equal(commitContextResultPresentation(f.renderer, f.G, f.doc, first), false);
  const second = render();
  assert.ok(second);
  f.doc.hidden = true;
  assert.equal(commitContextResultPresentation(f.renderer, f.G, f.doc, second), false);
  f.doc.hidden = false;
  f.m.result = structuredClone(f.m.result);
  assert.equal(commitContextResultPresentation(f.renderer, f.G, f.doc, render()), true);
  assert.equal(f.doc.body.children.length, 0);
});

test('a corrected result needs the matching native score and the same room before dismissal', () => {
  const f = runtime('results');
  const room = f.G.net.tr = {};
  f.loss();
  f.m.result = { winner: 0, coverage: [.008, .005] };
  assert.equal(f.renderer._refreshContextResult(), true);
  assert.match(f.doc.body.flat, /勝利.*0\.8%.*0\.5%/);
  f.restore();
  const ticket = captureContextResultPresentation(f.renderer, f.G);
  f.game.menus._results = { win: false, percents: [.6, .9] };
  assert.equal(commitContextResultPresentation(f.renderer, f.G, f.doc, ticket), false);
  f.game.menus._results = { win: true, percents: [.8, .5] };
  f.G.net.tr = {};
  assert.equal(commitContextResultPresentation(f.renderer, f.G, f.doc, ticket), false);
  f.G.net.tr = room;
  assert.equal(commitContextResultPresentation(f.renderer, f.G, f.doc, ticket), true);
});
