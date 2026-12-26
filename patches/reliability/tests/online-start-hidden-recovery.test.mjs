import assert from 'node:assert/strict';
import fs from 'node:fs';
import { retireSupersededContextResult } from '../../local-quality/result-continuation.mjs';
import test from 'node:test';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const exact = rel => adaptBuildSource(rel, fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8'));
const main = exact('src/main.js'), menus = exact('src/ui/menus.js');
const sessionSource = exact('src/net/session.js'), transportSource = exact('src/net/transport.js');
const readPatch = rel => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8');
function method(code, head, end = '\n  }') {
  const a = code.indexOf(head), b = code.indexOf(end, a + head.length);
  assert.ok(a >= 0 && b > a, head);
  return code.slice(a, b) + '\n  }';
}
const gameMethods = [
  '  _beginMatchFlow() {', '  async startNetMatch(cfg, nm) {', '  netMatchAborted(reason) {',
  '  async quitToMenu() {', '  _fade(to, ms) {', '  netMatchGo() {',
].map(head => method(main, head)).join('\n') + '\n' +
  method(main, '  async _buildWorld(map, flow = null', '    if (!await this._prepareLegacyPropRuntime');
const menuMethods = [
  '  show(name = null, opts = {}) {', '  _bindNet(n) {', '  _onNetState(state) {',
  '  _roomGone(msg) {', '  launchLobby() {',
].map(head => method(menus, head)).join('\n') + '\n' +
  menus.split('\n').find(line => line.startsWith('  _sc() {'));
const strip = code => code.replace(/^import[^;]+;\n/gm, '').replace(/^export \{[^;]+;\n/gm, '').replace(/^export /gm, '');
const helpers = [
  'reliability/session-admission.mjs', 'reliability/lobby-guards.mjs',
  'network-replication/queue-recovery.mjs', 'network-replication/utf8-length.mjs',
  'local-quality/platform-lifecycle.mjs', 'local-quality/platform-transport.mjs',
  'splatoon3/runtime/recovery-gate.mjs',
].map(p => strip(readPatch(p))).join('\n');

const boundaryStubs = `
 const G = { mode: 'menu', scene: {}, netm: null, failures: [], starts: 0 };
 const MAPS = [{id:'fixture'}], WEAPONS = {shooter:{}}, WEAPON_ORDER = ['shooter'], MATCH = {defaultDuration:180};
 const TEAM_PALETTES = [['a','b']], COLORBLIND_PALETTE = TEAM_PALETTES[0], BOT_NAMES = [];
 const NATIVE_IDS = ['fixture'], UNAVAILABLE_NATIVE_STAGES = [], nativeStageEnabled = true;
 const nativeStageRuleStatus = () => null, nativeStageFingerprint = () => null, nativeStageCompatible = () => true;
 const buildNativeWorld = (game, map, current) => game.loadStage(current);
 const mapNoBots = () => false, mapBossOk = () => true, bossFallbackMap = () => null, noBotsStartBlock = () => false;
 const mapTheme = () => 'day', depotMapFor = () => null, nativeSpawnYaw = () => 0, isRankedMode = () => false;
 const randomStyle = () => ({}), withCharacterSpecies = s => ({...s}), continuationReadyPlayers = () => new Set();
 const params = new URLSearchParams(), OUTBOUND_RECEIPT = Symbol(), emit = () => {}, t = s => s;
 const claimPreloadedMusic = () => null, cancelPreloadedMusic = () => {};
 const document = {documentElement:{classList:{contains:()=>false}}};
 const SCREENS = ['main','lobby','online'], WIPES = new Set(), LIGHT = new Set(), NETMOCK = false;
 const prefersReducedMotion = () => true, continuationNavigation = () => {}, safeCall = f => f();
 const JOIN_ERR = {}, GLYPHS = {}, tr = s => s;
 class NetMatch {
  constructor(s,cfg) { this.s=s;this.cfg=cfg;this.match=null; }
  bind(m) { this.match=m;G.netm=this; }
  dispose() { this._disposed=true;if(G.netm===this)G.netm=null; }
  go() {}
 }
 class Match {
  constructor(opts={}) { this.actors=[];this.state='init';this.attract=!!opts.attract; }
  setup() {}
  start() { assert.equal(this.state,'init');this.state='intro';G.starts++; }
  dispose() { this.disposed=true; }
 }
`;
function world() {
  let time = 100, serial = 0, newest;
  const jobs = new Map(), wire = [];
  const schedule = (f, delay, period = 0) => { const id = ++serial; jobs.set(id, { f, at: time+delay, period }); return id; };
  function advance(ms) {
    const end = time+ms;
    while (true) {
      const next = Array.from(jobs).filter(([,entry]) => entry.at <= end).sort((a,b)=>a[1].at-b[1].at)[0];
      if (!next) break;
      const [id,j] = next;
      time = j.at;
      if (j.period) j.at += j.period; else jobs.delete(id);
      j.f();
    }
    time=end;
  }
  class FakeSocket {
    constructor() { this.readyState=1;this.bufferedAmount=0;newest=this; }
    send(data) { wire.push([this,data]); }
    receive(data) { this.onmessage?.({data:typeof data==='string'?data:JSON.stringify(data)}); }
    close(_code,reason) { if(this.readyState===1){this.readyState=3;this.onclose?.({reason});} }
  }
  const v=vm.createContext({
    retireSupersededContextResult,
    assert,Date,URL,URLSearchParams,TextEncoder,WebSocket:FakeSocket,location:{search:'',hostname:'127.0.0.1'},
    performance:{now:()=>time},setTimeout:schedule,clearTimeout:i=>jobs.delete(i),
    setInterval:(f,d)=>schedule(f,d,d),clearInterval:i=>jobs.delete(i),console:{error(){},warn(){}},
  });
  vm.runInContext(boundaryStubs+'\n'+helpers+'\n'+strip(transportSource)+'\n'+strip(sessionSource)+`
    class Game { ${gameMethods} }
    class Menus { ${menuMethods} }
    installRecoveryEntryGuards(Game);
    G.net=new NetSession();
    G.game=new Game();
    G.game.menus=G.menus=Object.assign(new Menus(),{current:'lobby',_stack:['lobby'],_swapToken:0,api:{},
      _swap(){},wipe:{busy:false},toasts:[],toast(s,o){this.toasts.push([s,o?.kind]);}});
    G.menus._bindNet(G.net);
    const opacity=[];
    G.match=G.game.match=new Match({attract:true});
    Object.assign(G.game,{mapDef:MAPS[0],layoutId:'old',_builtQuality:'high',settings:{quality:'high'},theme:'day',
      fadeEl:{style:new Proxy({},{set(object,key,value){if(key==='opacity'||key==='pointerEvents')opacity.push([performance.now(),key,value]);object[key]=value;return true;}})},
      showcase:{hide(){},leaveLobby(){}},loadStage(){return Promise.resolve();},_warmCharacters(){return Promise.resolve();},
      _stopLocalLoops(){},_applyNight(){},_setPalette(){},_pickPalette(){},_playMusic(){},_startGyro(){},
      _startAttract(){if(terminalRecoveryRequired(this))return;this.match?.dispose();this.match=G.match=new Match({attract:true});this._matchFlow=null;},
      input:{exitLock(){},requestLock(){}},rig:{follow(){}},minimap:{setViewerTeam(){}}
    });
    // Existing audio readiness is a no-I/O promise seam, not a media request.
    G.audio={requireRecordedMainShot:()=>Promise.resolve(true)};
    G.env={theme:'day'};G.paint={clear(){}};
    G.projectiles=G.fx={clear(){}};
    G.net.on('error',e=>G.failures.push(e.message));
    globalThis.fixture={G,opacity,PROTO,COMPAT};
  `,v,{filename:'emitted online lifecycle fixture'});
  const {G,opacity,PROTO,COMPAT}=v.fixture,n=G.net,g=G.game;
  function join(number) {
    const p=n.join('ROOM'+number,'Guest'), w=newest;
    w.receive({t:'welcome',id:'guest'+number,host:'host',proto:PROTO,compat:COMPAT,
      members:[{id:'host',name:'Host'},{id:'guest'+number,name:'Guest'}]});
    return p.then(()=>{assert.equal(n.state,'lobby');return w;});
  }
  const cfg = id => ({k:'start',proto:PROTO,compat:COMPAT,map:'fixture',id,time:'day',duration:180,
    difficulty:'normal',mode:'turf',host:'host',roster:[
      {owner:'host',name:'Host',weapon:'shooter',team:0,slot:0,nid:0,bot:false},
      {owner:n.myId,name:'Guest',weapon:'shooter',team:1,slot:0,nid:1,bot:false},
    ]});
  const forced = { n,g,G,join,cfg,advance,wire,opacity, now:()=>time };
  return forced;
}

const flush = () => new Promise(resolve=>setImmediate(resolve));
async function afterFade(f) { await flush(); f.advance(400); await flush(); }
function toasts(f) { return Array.from(f.g.menus.toasts, row=>Array.from(row)); }
function drawable(f) { return [f.g.menus.current,f.g.fadeEl.style.opacity,f.g.fadeEl.style.pointerEvents]; }
async function starting(f,id='old') {
  await f.join(0);
  const p=f.n._begin(f.cfg(id));
  return { p };
}
async function finishNew(f,w,id) {
  const at=f.now(), from=f.opacity.length;
  f.g.menus.show('lobby');
  const pending=f.n._begin(f.cfg(id));
  await afterFade(f);await pending;
  assert.equal(f.n._setupReady,true);
  const readies=f.wire.filter(([ws,s])=>ws===w&&s.includes('"k":"ready"'));
  assert.equal(readies.length,1);assert.ok(readies[0][1].includes(id));
  for(let i=0;i<2;i++)w.receive('m|host|'+JSON.stringify({k:'go',id}));
  assert.equal(f.n.state,'match');assert.equal(f.G.starts,1);assert.equal(f.g.match.state,'intro');
  assert.deepEqual(Array.from(f.opacity.slice(from), row=>[row[0]-at,row[1],row[2]]),
    [[0,'opacity','1'],[0,'pointerEvents','all'],[400,'opacity','0'],[400,'pointerEvents','none']]);
}

test('still-owned hidden native START failure recovers, including repeat/rejoin order', async () => {
  for(let pair=0;pair<5;pair++) {
    const f=world();
    f.g.loadStage=() => Promise.reject(new Error('synthetic native load rejection'));
    const {p}=await starting(f);
    await afterFade(f);await p;
    assert.equal(f.n.state,'error');
    await afterFade(f);
    assert.deepEqual(drawable(f),['main','0','none']);
    assert.deepEqual(toasts(f),[['Could not start the match',undefined]]);
    assert.equal(f.G.failures.length,1);assert.equal(f.g._matchFlow,null);assert.equal(f.n.tr,null);
    f.g.loadStage=()=>Promise.resolve();
    await finishNew(f,await f.join(2),'fresh');
  }
});

test('the original mounted lobby failure shows one Online error and no Home fade', async () => {
  const f=world();
  delete f.G.audio.requireRecordedMainShot; // No-I/O setup dependency refused before show(null).
  const {p}=await starting(f); await p;
  assert.equal(f.n.state,'error');assert.equal(f.g.menus.current,'online');
  assert.deepEqual(toasts(f),[['Could not start the match','error']]);assert.equal(f.opacity.length,0);
});

test('synchronous error listener entering a new room prevents recovery of the old START', async () => {
  const f=world();let fresh;
  f.n.on('state',e=>{if(e.state==='error'&&!fresh)fresh=f.join(2);});
  f.g.loadStage=()=>Promise.reject(new Error('synthetic native load rejection'));
  const {p}=await starting(f);await afterFade(f);await p;assert.ok(fresh);
  f.g.loadStage=()=>Promise.resolve();await finishNew(f,await fresh,'fresh');
  assert.deepEqual(toasts(f),[]);
});

test('remote close recovery is unchanged except no stale toast after a newer START during its fade', async () => {
  for(const superseded of [false,true]) {
    const f=world(), w=await f.join(0);let reject;
    f.g.loadStage=()=>new Promise((_,r)=>{reject=r;});
    const old=f.n._begin(f.cfg('old'));await afterFade(f);
    assert.equal(typeof reject,'function');const oldFlow=f.g._matchFlow;
    w.close(1006,'ordinary relay disconnect');
    if(superseded){
      const next=await f.join(2);
      f.g.loadStage=()=>Promise.resolve();
      const win=finishNew(f,next,'fresh');
      await flush();reject(Object.assign(new Error('obsolete'),{name:'AbortError'}));await old;await win;
      assert.deepEqual(toasts(f),[]);assert.notEqual(f.g._matchFlow,oldFlow);
    }else {
      reject(Object.assign(new Error('obsolete'),{name:'AbortError'}));await old;await afterFade(f);
      assert.deepEqual(drawable(f),['main','0','none']);
      assert.deepEqual(toasts(f),[['Lost connection to the room',undefined]]);
    }
    assert.equal(f.wire.filter(([ws,s])=>ws===w&&s.includes('"k":"ready"')).length,0);
  }
});

test('scene replacement during recovery and terminal reload-required events own their own UI', async () => {
  for(const terminal of [false,true]) {
    const f=world();let fail;
    f.g.loadStage=()=>new Promise((_,r)=>{fail=r;});
    const {p}=await starting(f);
    await afterFade(f);
    if(terminal) f.g.R={_contextLost:true};
    fail(new Error('synthetic native load rejection'));await p;
    if(!terminal) f.G.scene={replacement:true};
    await afterFade(f);
    assert.equal(f.n.state,'error');assert.notEqual(f.g.menus.current,'main');
    assert.deepEqual(toasts(f),[]);assert.equal(f.G.starts,0);assert.equal(f.G.failures.length,1);
  }
});
