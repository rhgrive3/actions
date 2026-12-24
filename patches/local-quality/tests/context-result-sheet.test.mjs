import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { contextResultSnapshot, ownContextResultPad, refreshContextResultAtState, presentResultPodium, restoreDeferredResultPodium, showContextResult } from '../result-continuation.mjs';
import { installRankedNetwork } from '../../splatoon3/runtime/ranked/network.mjs';
import { turfPoints } from '../../splatoon3/runtime/special-paint-rate.mjs';

const root=new URL('../../../',import.meta.url);
const composed=rel=>adaptBuildSource(rel,fs.readFileSync(new URL('inkwave-public/'+rel,root),'utf8'));
const source=composed('src/core/renderer.js');
const methods=source.slice(source.indexOf('  _clearContextRestoreWatch() {'),source.indexOf('  setScene(scene, camera) {'));
const result={winner:1,coverage:[.006,.009]};
function runtime(state='judge', r=result) {
  const m={state,mode:'turf',follower:false,local:{team:0},actors:[{team:0,isLocal:true,name:'A<',stats:{turf:101,splats:2,assists:1,deaths:0}}],result:r};
  const game={match:m,menus:{current:state==='results'?'results':null},mapDef:{name:'Museum'},palette:{names:['Alpha','Bravo']},profile:{xp:721,matches:1}};
  const doc={activeElement:null,documentElement:{lang:'ja'},hidden:false,addEventListener(){},removeEventListener(){}};
  function el(tag){return {tag,children:[],style:{},listeners:{},textContent:'',setAttribute(k,v){this[k]=v;},append(...els){for(const e of els){e.parent=this;this.children.push(e);}},appendChild(e){this.append(e);},addEventListener(k,v){this.listeners[k]=v;},remove(){if(this.parent)this.parent.children=this.parent.children.filter(e=>e!==this);},focus(){doc.activeElement=this;},get flat(){return [this.textContent,...this.children.map(e=>e.flat)].join(' ');}}}
  doc.createElement=el;doc.body=el('body');const net={departed:0,active:true,leave(){this.departed++;}};
  const G={game,match:m,net,netm:null},timers=[], token={reloads:0};
  const C=vm.runInNewContext('class R {'+methods+'};R',{G,document:doc,showContextResult,restoreDeferredResultPodium,resultTurfPoints:turfPoints,console,
    window:{location:{reload(){token.reloads++;}}},setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){}});
  const renderer=game.R=new C();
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
    const prior=structuredClone(f.game.profile);f.restore();assert.deepEqual(f.game.profile,prior);assert.equal(f.renderer._contextLost,false);assert.equal(f.doc.body.children.length,0);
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
 f.restore();restoreDeferredResultPodium(f.game);assert.equal(calls,1);assert.equal(f.game.profile.xp,721);
 for(const stale of ['match','screen']){const q=runtime('results');q.loss();presentResultPodium(q.game,q.m,draw);if(stale==='match')q.game.match={};else q.game.menus.current='lobby';q.restore();assert.equal(calls,1);}
 presentResultPodium(f.game,f.m,draw);assert.equal(calls,2);
});
test('normal renderer event ownership and both production results publishers are composed; score flow is not reinvoked by fallback',()=>{
 const game=composed('src/main.js'); assert.match(game,/state === 'judge' \|\| state === 'results'\)\) refreshContextResultAtState/);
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
   f.restore();restoreDeferredResultPodium(g);assert.equal(draws,1);assert.equal(saved,online?0:1);assert.equal(menuWrites,1);
 }
});
test('modal owns all keyboard edges (including native activation) before the actual window Input handler and all pad menu edges through neutral',()=>{
 const f=runtime('results'); f.loss();const dialog=f.doc.body.children[0], [card]=dialog.children;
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
 const g=f.game;g.input={pad:{buttons:[{pressed:false}],axes:[0,0]},padMenuPressed:new Set(),padPressed:new Set(),padAxis:()=>0,consumePadMenuButton(){}};
 g.menus.nav=()=>hidden++;
 const main=composed('src/main.js'),i=main.indexOf('  _padMenus(dt = 1 / 60) {'),j=main.indexOf('\n  }',i)+4;
 const pad=vm.runInNewContext('({'+main.slice(i,j)+'})._padMenus',{G:f.G,ownContextResultPad});
 function held(b,edge){g.input.pad.buttons[0].pressed=b;if(edge)g.input.padMenuPressed.add(0);pad.call(g);}
 held(true,true);assert.equal(clicks,0);held(false);held(true,true);assert.equal(clicks,1);assert.equal(hidden,1);
 f.restore();held(true,true);assert.equal(hidden,1);held(false);held(true,true);assert.ok(hidden>1);
});
test('real ranked NetMatch wrapper enriches native guest result after judge notification; pending changes to counts without another frame or menu event',async()=>{
 const f=runtime('finish',null);const m=f.m;m.mode='zones';m.follower=true;
 m.ranked={winner:0,result(){return {winner:0,mode:'zones',counts:[0,37],knockout:true};}};
 class NetMatch{onMessage(_from,d){
   m.result={coverage:d.cov,winner:d.win};m.state='judge';refreshContextResultAtState(f.game,m,'judge');
   assert.match(f.doc.body.flat,/判定待ち/);assert.doesNotMatch(f.doc.body.flat,/%|勝利/);
 }}
 installRankedNetwork({NetMatch,G:f.G,emit(){}});const nm=f.G.netm=new NetMatch();
 Object.assign(nm,{match:m,cfg:{id:'m'},s:{hostId:'host'},isHost:false});
 f.loss();nm.onMessage('host',{k:'res',cov:[1,.63],win:0});await Promise.resolve();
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
