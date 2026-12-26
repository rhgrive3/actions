import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const read = file => fs.readFileSync(new URL('../../../'+file,import.meta.url),'utf8');
const menus = adaptBuildSource('src/ui/menus.js',read('inkwave-public/src/ui/menus.js'));
const main = adaptBuildSource('src/main.js',read('inkwave-public/src/main.js'));
const range = read('patches/practice-range/runtime/menu.mjs');
const duel = read('patches/splatoon3/duel/menu.mjs');
const art = read('inkwave-public/src/ui/menu-art.js');
const part = (code,a,b) => {
  const at=code.indexOf(a), end=code.indexOf(b,at+1);
  assert.ok(at>=0&&end>at,a);
  return code.slice(at,end);
};
const only=code=>menus.split('\n').find(line=>line.startsWith('const '+code+' '));
const menuMethods=[
  part(menus,'  show(name = null, opts = {}) {','\n  setLoading('),
  part(menus,'  _swap(name, opts) {','\n  /** mode:'),
  part(menus,'  _runWipe(mid, mode','\n  _titleGo('),
  part(menus,'  _nav(dir) {','\n  /** Keyboard / pad'),
  part(menus,'  _header(title,','\n  _btn('),
  part(menus,'  _startMatch() {','\n  /** Put a live 3D portrait'),
];
const wipeMethods=[
  part(art,'  get busy()','\n  get running()'),
  part(art,'  run({ a =','\n  _setupFull('),
  part(art,'  _frame(now) {','\n  _edge(r,'),
];
const glue = [only('SCREENS'),only('WIPES'),only('LIGHT'),only('PLAY_MODE_IDS'),
  art.split('\n').find(line=>line.startsWith('export const WIPE = ')).slice(7),
  part(range,'function startRange(','\nfunction rangeCard('),
  part(duel,'const L =','\nexport function duelCard'),
  'class Menus {'+menuMethods.join('\n')+'}',
  'class Game {'+part(main,'  _beginMatchFlow() {','\n  async startMatch(')+'}',
  'class Wipe {'+wipeMethods.join('\n')+'}',
  '({ Menus, Game, Wipe, startRange, pickDuel: pick })',
].join('\n');

const stageFor={range:'range',duel:'depot',setup:'tidewater'};
const launchRoutes=['range','duel','setup'];

function fixture({ route, touch, fail = false, reduced = false }) {
  let now=1000, prepared=0, failed=false;
  const ordered=[], starts=[], options=[];
  const rootClass={add(){},remove(){},toggle(){},contains(v){return touch&&v==='iw-touch'}};
  const newEl=()=>({classList:rootClass,dataset:{},querySelector(){return null;},querySelectorAll(){return [];},remove(){}});
  const element=newEl();
  const G={mode:'menu'};
  const {Menus,Game,Wipe,startRange,pickDuel}=vm.runInNewContext(glue,{
    G, nativeStageEnabled:false, UNAVAILABLE_NATIVE_STAGES:[], RANGE_ID:'range', DEPOT_ID:'depot', isJa:false,
    RANKED_MODE_IDS:['zones','tower','rainmaker','clams'],
    document:{documentElement:{classList:rootClass}}, performance:{now:()=>now},
    zevantStopThumbs(){}, zevantDetachThumbs(){},
    prefersReducedMotion:()=>reduced, continuationNavigation(){}, safeCall:fn=>typeof fn==='function'&&fn(),
    h:(tag,props,...children)=>({tag,props,children}), GLYPHS:{back:'back'}, splatSVG:()=>'', restartAnim(){}, t:x=>x,
    innerWidth:840, innerHeight:480, devicePixelRatio:1,
    rng:()=>()=>.5, shade:x=>x, TAU:2*Math.PI,
    cancelAnimationFrame(){},requestAnimationFrame:()=>1,setTimeout:()=>1,clearTimeout(){},
    console:{error:()=>{ failed=true; },warn:()=>{}},
  });
  const m=new Menus(),g=new Game(),wipe=new Wipe();
  Object.assign(wipe,{
    cv:{width:0,height:0},ctx:{clearRect(){},setTransform(){}},mark:{classList:rootClass},host:{classList:rootClass,dataset:{}},
    isFrozen:()=>false,timeScale:1,_setupFull(){},_setupLight(){},_drawFull(){},_drawLight(){},_drawFade(){},
  });
  Object.assign(m,{
    current:'main',_scr:{name:'main',el:element},el:element,_stack:['main'],_swapToken:0,_focusMem:{},wipe,
    _shownAt:0,_setup:{mapId:'tidewater',mode:'turf',difficulty:'normal',duration:180,times:{}},
    layer:{appendChild(){},addEventListener(){},querySelectorAll(){return [];}}, _setFocus(){}, _news:{maybeShow(){}},
    _scr_main:()=>({el:newEl()}), _scr_mode:()=>({el:newEl()}), _scr_setup:()=>({el:newEl()}),
    _accent:()=>['#123456','#654321'],
    _stageTime:()=> 'day', _openModal(o){this._modal=o;}, _closeModal(){this._modal=null;}, _burstAt(){},_sfx(){},_hint(){},toast(){ordered.push('toast');},
    api:{ prepareMatch(){prepared++;ordered.push('prepare');},startMatch:(o)=>g._startMenuMatch(o),setSettings(){}, },
  });
  g.menus=m;g.match={};
  g.quitToMenu=async()=>{g.match={};g._matchFlow=null;m.show('main',{light:false});return g.match;};
  g.startMatch=async (o,flow)=>{
    assert.ok(flow.current()); starts.push(o.mapId);options.push(o);ordered.push('start');
    if(fail&&starts.length===1)throw Error('controlled start failure');
    m.show(null,{instantLeave:true});
  };
  const enter=()=>{
    if(m.current==='main')m.show('mode',{push:true,light:false});
    now+=300;
    if(route==='setup'&&m.current==='mode')m.show('setup',{push:true,light:false});
    now+=300;
  };
  enter();
  const pointerBack=()=>m._header('PLAY').children[0].props.onclick();
  const clickStart=(teamSize=2)=>{
    if (route==='duel') {
      pickDuel(m,null);
      m._modal.buttons[teamSize===2?0:1].accept();
      return;
    }
    if (route==='range') startRange(m,null);
    else m._startMatch();
  };
  const tick = ms => {
    for(let e=0;e<ms;e+=25){now+=25;if(wipe.r)wipe._frame(now);}
  };
  return {m,g,starts,options,ordered,enter,shownAge:ms=>{ m._shownAt=now-ms; },pointerBack,clickStart,tick,prepared:()=>prepared,failed:()=>failed};
}

for(const route of launchRoutes)for(const touch of [false,true])test(route+' accepted pointer Back retires only that pending launch; touch='+touch,()=>{
  const f=fixture({route,touch});
  f.clickStart(); f.clickStart();
  assert.equal(f.prepared(),1,'the preparation/permission remains in one accepted gesture');
  assert.equal(f.m._starting,true);
  f.tick(75);
  f.pointerBack();
  assert.equal(f.m.current,route==='setup'?'mode':'main','the normal header Back actually changed screen');
  f.tick(1600);
  assert.deepEqual(f.starts,[],'the stale midpoint cannot launch after the accepted Back');
  assert.equal(f.m._starting,false,'unrelated navigation is no longer locked');
  f.enter();f.clickStart();f.tick(1600);
  assert.deepEqual(f.starts,[stageFor[route]]);
  assert.equal(f.m.current,null);
});

for(const route of launchRoutes)test(route+' stale first midpoint cannot consume a newer launch on the reopened screen',()=>{
  const f=fixture({route,touch:false});
  f.clickStart();f.tick(75);f.pointerBack();
  f.enter();f.clickStart();
  assert.equal(f.prepared(),2);
  assert.equal(f.m._starting,true);
  assert.deepEqual(f.starts,[],'InkWipe.run retires the old midpoint while arming the new one');
  f.tick(1600);
  assert.deepEqual(f.starts,[stageFor[route]]);
});

test('ordinary setup, practice and small-team launches remain single, including a legitimate retry after Game recovery',async()=>{
  for(const route of launchRoutes){
    const f=fixture({route,touch:false,fail:true});
    f.clickStart();f.clickStart();f.tick(1600);
    await Promise.resolve();await Promise.resolve();await Promise.resolve();
    assert.equal(f.failed(),true);
    assert.equal(f.m.current,'main');
    assert.equal(f.starts.length,1);
    f.enter();f.clickStart();f.tick(1600);
    assert.equal(f.prepared(),2);
    assert.equal(f.starts.length,2);
    assert.equal(f.m.current,null);
    assert.deepEqual(f.ordered.filter(x=>x==='prepare'||x==='start'),['prepare','start','prepare','start']);
  }
});


test('a rejected Back or same-screen request does not cancel an accepted start; reduced motion reaches the same owner',()=>{
  for(const route of launchRoutes) {
    const f=fixture({route,touch:true,reduced:true});
    f.clickStart(1);
    const screen=f.m.current, owner=f.m._scr;
    f.m.show(screen);
    assert.equal(f.m._scr,owner);
    assert.equal(f.m._nav('back'),true);
    assert.equal(f.m.current,screen,'keyboard/pad Back remains swallowed during launch');
    f.shownAge(100); // still inside the existing pointer debounce window
    f.pointerBack();
    assert.equal(f.m._starting,true);
    assert.equal(f.m.current,screen);
    f.tick(1600);
    assert.deepEqual(f.starts,[stageFor[route]]);
    if (route==='duel') assert.equal(f.options[0].teamSize,1);
  }
});
