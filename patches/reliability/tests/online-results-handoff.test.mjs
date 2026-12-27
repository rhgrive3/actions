import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const built = process.env.INKWAVE_BUILT_SITE;
const rel = 'src/main.js';
const raw = fs.readFileSync(built ? path.join(built, rel) : new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
const source = built ? raw : adaptBuildSource(rel, raw);
const start = source.indexOf('  async netMatchEnd() {');
const stop = source.indexOf('\n  // the room went away', start);
assert.ok(start >= 0 && stop > start);
const resultEndMethod = source.slice(start, stop);

const copy = value => JSON.parse(JSON.stringify(value));
const turn = () => new Promise(resolve => setImmediate(resolve));
function latch() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
const extras = `export {NetSession} from './inkwave-public/src/net/session.js';
export {PROTO, COMPAT} from './inkwave-public/src/net/transport.js';
export {chooseOnlineContinuation} from './patches/splatoon3/runtime/disconnect-fidelity.mjs';
export {turfPoints} from './patches/splatoon3/runtime/special-paint-rate.mjs';`;

// Two page realms are enough: each scenario disposes its session before the
// next one. Keep fresh Game/NetSession/timers without relinking the whole app.
const realmByPeer = new Map();
// Feed the real registry a small build manifest; no stage bundle or browser I/O.
const nativeBuild = {
  runtimeSha256:'fixture-runtime',
  stages:[{id:'inkblot', name:'Inkblot', integritySha256:'fixture-stage'}],
  unavailableStages:[{id:'unprepared-stage', name:'Unprepared', reason:'no installed pack'}],
};
const nativeFingerprint = 'native-stage-v1:inkblot:fixture-stage:fixture-runtime';
const stageConfig = (rel, body) => rel === 'patches/native-stages/runtime/build-config.mjs'
  ? 'export const nativeStageBuild=' + JSON.stringify(nativeBuild) + ';' : body;
async function peer(id, native = false) {
  const realm = id + ':' + native;
  if (!realmByPeer.has(realm)) realmByPeer.set(realm, await fixture({
    productionComposition: true, fullRuntime: true, realProjectiles: true, extraExports: extras,
    ...(native ? { adaptRuntime: stageConfig, adaptEmittedRuntime: stageConfig } : {}),
  }));
  const f = realmByPeer.get(realm);
  assert.equal(f.G.netm ?? null, null, 'the last session disposed its bound NetMatch');
  f.G.projectiles.clear(); f.G.actors = [];
  const session = f.G.net = new f.NetSession(), frames = [], timers = new Map(), fade = latch();
  let serial = 0;
  Object.assign(f.context, {
    setTimeout: (fn, ms) => { timers.set(++serial, {fn, ms}); return serial; },
    clearTimeout: id => timers.delete(id),
    G: f.G,
  });
  const menu = {
    current: 'results', launches: [],
    show(screen) { this.current = screen; },
    launchLobby() { this.launches.push(this.current); },
  };
  const actors = ['host','guest'].map((owner, team) => Object.assign(f.make(), {nid:team, owner, team, remote: owner !== id}));
  const names = actors.map(a => ({id:a.owner, name:a.owner, team:a.team, host:a.owner==='host', weapon:'shooter', style:null, ready:false, ping:0}));
  const oldMatch = {id:'old', mode:'turf', state:'results', actors, time:0, result:{coverage:[.55,.45], winner:0}};
  const game = f.G.game = vm.runInContext('new class Game {' + resultEndMethod + '}', f.context);
  const starts = [], goes = [];
  Object.assign(game, {
    match: oldMatch, profile:{name:id,weapon:'shooter'}, settings:{}, menus:menu,
    input:{exitLock(){}}, showcase:{hide(){}}, _playMusic(){},
    _beginMatchFlow(){return (this._matchFlow = {current:()=>true});},
    _fade(alpha, ms){return alpha === 1 && ms === 350 ? fade.promise : Promise.resolve();},
    _startAttract(){this.match = f.G.match = {attract:true};},
    async startNetMatch(cfg, nm) {
      starts.push(cfg.id);
      this.match = f.G.match = {id:cfg.id, mode:'turf', actors:[], time:0, state:'init'};
      nm.bind(this.match);
    },
    netMatchGo(){goes.push(this.match.id);},
  });
  f.G.match = oldMatch;
  session.myId = id; session.hostId = 'host';
  session.state = 'match';
  session._members = new Map(names.map(p=>[p.id,p.name]));
  Object.assign(session.lobby, {players:names, mode:'turf', bots:false, teamsConfirmed:true, map:'cargo', time:'day', duration:180, difficulty:'normal', palette:0});
  const transport = session.tr = {
    broadcast(d){frames.push({data:copy(d)}); return true;},
    sendTo(to,d){frames.push({to,data:copy(d)}); return true;},
    lock(value){frames.push({lock:value}); return true;}, close(){},
  };
  const nm = new f.NetMatch(session, {id:'old', map:'cargo', mode:'turf'});
  session.match = nm;
  session._startCfg = nm.cfg;
  nm.bind(oldMatch);
  assert.equal(f.G.netm,nm);
  return {...f,session,transport,frames,timers,fade,menu,oldMatch,game,nm,starts,goes};
}
function deliver(from,to) {
  for (const {data,to:recipient} of from.frames.splice(0)) {
    if (data && (!recipient || recipient === to.session.myId)) to.session._message(from.session.myId, data);
  }
}
async function startNext(h,g) {
  assert.equal(h.chooseOnlineContinuation(h.nm,'keep'),true);
  deliver(h,g);
  assert.equal(g.chooseOnlineContinuation(g.nm,'keep'),true);
  deliver(g,h); deliver(h,g);
  assert.equal(h.game._netEnding,true); assert.equal(g.game._netEnding,true);
  h.fade.resolve(); await turn();
  assert.equal(h.session.canStart(),true,'existing two-keep host admission');
  assert.equal(h.session.start(),true);
  assert.equal(h.starts.length,0,'must still wait for relay acknowledgement');
  const next = h.frames.find(x => x.data?.k==='start').data;
  assert.notEqual(next.id,'old');
  h.session._control({t:'start_result', id:next.id, ok:true});
  await turn();
  assert.equal(h.starts.length,1,'existing accepted START entry');
  return next;
}
const finish = async (...peers) => { for (const p of peers) { p.fade.resolve(); p.session.leave(true); } await turn(); };

for (const delayed of [false,true]) test(`two Continue choices, ${delayed?'guest finishes fade after START':'guest already in lobby'}`, async () => {
  const h = await peer('host'), g = await peer('guest');
  try {
    const next = await startNext(h,g);
    if (!delayed) { g.fade.resolve(); await turn(); }
    deliver(h,g);
    if (delayed) {
      assert.equal(g.session.state,'match');
      assert.deepEqual(g.starts,[]);
      assert.equal(g.session.match,g.nm,'old results retain ownership until fade completes');
      g.fade.resolve();
    }
    await turn();
    assert.deepEqual(g.menu.launches,['lobby'],'deferred START uses the real menu launch entry');
    assert.deepEqual(g.starts,[next.id]);
    deliver(g,h); deliver(h,g);
    assert.deepEqual(h.goes,[next.id]); assert.deepEqual(g.goes,[next.id]);
    assert.equal(g.session.state,'match');
  } finally { await finish(h,g); }
});

test('foreign, prior-round, incompatible, malformed and late duplicate controls cannot replace the valid handoff', async () => {
  const h = await peer('host'), g = await peer('guest');
  try {
    const next = await startNext(h,g);
    const lobby = h.frames.findLast(f=>f.data?.k==='lobby').data;
    g.session._message('foreign', {...next,id:'intruder', host:'foreign'});
    g.session._message('host', {...next,id:'old'});
    g.session._message('host', {...next,id:'incompatible', compat:'old-version'});
    g.session._message('host', {...next,id:'bad-roster', roster:next.roster.filter(r => r.owner!=='guest')});
    g.session._message('host', lobby);
    g.session._message('host', {...lobby,l:{...lobby.l, duration:-1}});
    g.session._message('host', next);
    g.session._message('host', {...next,id:'later'});
    g.session._message('host', {k:'go',id:'old'});
    g.fade.resolve(); await turn();
    assert.deepEqual(g.starts,[next.id]);
    assert.equal(g.session.lobby.duration,lobby.l.duration);
    assert.deepEqual(g.goes,[]);
    g.session._message('host',{k:'go',id:next.id});
    g.session._message('host',{k:'go',id:next.id});
    assert.deepEqual(g.goes,[next.id]);
  } finally { await finish(h,g); }
});

const invalidStageCases = [
  ['old native fingerprint', {nativeStage:'obsolete'}],
  ['missing native fingerprint', {nativeStage:undefined}],
  ['unavailable pack', {map:'unprepared-stage',nativeStage:undefined}],
  ['unsupported native rule', next => ({
    mode:'boss',
    roster:next.roster.map((r,slot)=>({...r,team:0,slot})),
  })],
];
function invalidStageStart(next, kind, patch) {
  return {...next, ...(typeof patch === 'function' ? patch(next) : patch), id:'bad-' + kind};
}
for (const [kind, patch] of invalidStageCases) test(`a START with ${kind} cannot block a valid native rematch`, async () => {
  const h = await peer('host',true), g = await peer('guest',true);
  try {
    h.session.lobby.map = 'inkblot';
    const next = await startNext(h,g);
    assert.equal(next.nativeStage,nativeFingerprint,'native release fingerprint came from the real host START');
    const errors = []; g.session.on('error', e => errors.push(e.message));
    g.session._message('host',invalidStageStart(next,kind,patch));
    deliver(h,g); g.fade.resolve(); await turn();
    assert.deepEqual(g.starts,[next.id]);
    assert.deepEqual(errors,[],'an invalid deferred packet has no ordinary _begin side effects');
    assert.equal(g.session.tr,g.transport);
    deliver(g,h); deliver(h,g);
    assert.deepEqual(g.goes,[next.id]);
  } finally { await finish(h,g); }
});

test('invalid native STARTs alone do not leave the guest lobby or launch', async () => {
  const h = await peer('host',true), g = await peer('guest',true);
  try {
    h.session.lobby.map = 'inkblot';
    const next = await startNext(h,g);
    const errors = []; g.session.on('error', e => errors.push(e.message));
    for (const [kind, patch] of invalidStageCases) g.session._message('host',invalidStageStart(next,kind,patch));
    g.fade.resolve(); await turn();
    assert.deepEqual(g.starts,[]); assert.deepEqual(g.goes,[]); assert.deepEqual(errors,[]);
    assert.equal(g.session.tr,g.transport); assert.equal(g.session.state,'lobby');
    assert.equal(g.frames.some(f=>f.data?.k==='ready'),false);
    assert.equal(g.menu.current,'lobby');
  } finally { await finish(h,g); }
});

test('ordinary lobby START still rejects native rules and disconnects on asset disagreement', async () => {
  const g = await peer('guest',true);
  try {
    g.session.endMatch();
    const errors = []; g.session.on('error', e => errors.push(e.message));
    const cfg = {
      k:'start', proto:g.PROTO, compat:g.COMPAT, id:'native-start', host:'host',
      mode:'boss', map:'inkblot', nativeStage:nativeFingerprint,
      roster:['host','guest'].map((owner,nid)=>({owner,nid,slot:nid,team:0,bot:false,weapon:'shooter',style:null,name:owner})),
    };
    g.session._message('host',cfg); await turn();
    assert.equal(g.session.state,'lobby'); assert.equal(g.session.tr,g.transport);
    assert.match(errors.at(-1),/ボスバトルに対応していません/);
    g.session._message('host',{...cfg,mode:'turf',nativeStage:'obsolete'}); await turn();
    assert.equal(g.session.state,'error'); assert.equal(g.session.tr,null);
    assert.match(errors.at(-1),/Stage assets differ/);
    assert.deepEqual(g.starts,[]);
  } finally { await finish(g); }
});

test('early GO after an accepted next START still waits for local setup', async () => {
  const h = await peer('host'), g = await peer('guest');
  const setup = latch();
  try {
    const next = await startNext(h,g);
    const startGame = g.game.startNetMatch;
    g.game.startNetMatch = async function(...args) { await startGame.apply(this,args); await setup.promise; };
    deliver(h,g);
    const timeout = [...h.timers.values()].find(t=>t.ms===12000);
    assert.ok(timeout, 'host still uses its ordinary readiness deadline');
    timeout.fn(); deliver(h,g);
    g.fade.resolve(); await turn();
    assert.deepEqual(g.starts,[next.id]);
    assert.deepEqual(g.goes,[]);
    assert.equal(g.session.state,'starting');
    setup.resolve(); await turn();
    assert.deepEqual(g.goes,[next.id]);
  } finally { setup.resolve(); await finish(h,g); }
});

for (const change of ['leave','host change','transport change']) test(`a buffered START cannot outlive ${change}`, async () => {
  const h = await peer('host'), g = await peer('guest');
  try {
    await startNext(h,g); deliver(h,g);
    if (change==='leave') g.session.leave(true);
    if (change==='host change') {
      g.session._members.set('nextHost','Next');
      g.session._control({t:'leave',id:'host',host:'nextHost'});
    }
    if (change==='transport change') g.session.tr = {...g.transport};
    g.fade.resolve(); await turn();
    assert.deepEqual(g.starts,[]);
    assert.deepEqual(g.goes,[]);
  } finally { await finish(h,g); }
});

test('an active battle and a guest who has not chosen Continue do not accept a new START', async () => {
  const h = await peer('host'), g = await peer('guest');
  try {
    h.chooseOnlineContinuation(h.nm,'keep');
    deliver(h,g); await turn();
    assert.equal(h.game._netEnding,undefined);
    assert.equal(h.session.canStart(),false); assert.equal(h.session.start(),false);
    const roster = ['host','guest'].map((owner,nid)=>({owner,nid,slot:0,team:nid,bot:false,weapon:'shooter',style:null,name:owner}));
    const packet = {k:'start', proto:g.PROTO, compat:g.COMPAT, id:'other', host:'host', map:'cargo', mode:'turf', roster};
    g.oldMatch.state = 'playing';
    g.session._message('host', packet);
    g.oldMatch.state = 'results';
    g.session._message('host', packet);
    g.session.endMatch(); await turn();
    assert.deepEqual(g.starts,[]);
  } finally { await finish(h,g); }
});

test('same result packet preserves fractional personal Turf through JSON and guest admission', async () => {
  const h = await peer('host'), g = await peer('guest');
  try {
    const areas = [333.375, 666.5625];
    assert.deepEqual(areas.map(g.turfPoints),[100,199]);
    assert.deepEqual(areas.map(Math.round).map(g.turfPoints),[99,200],'rounding area before conversion is the old mismatch');
    for (const [i,a] of h.oldMatch.actors.entries()) Object.assign(a.stats,{turf:areas[i],splats:i+2,deaths:i+3});
    g.oldMatch.result = null; g.oldMatch.state = 'finish';
    g.oldMatch.setState = function(state){this.state=state;};
    const result = {coverage:[.55,.45],winner:0};
    h.nm.sendResult(result);
    const sent = h.frames.find(f=>f.data?.k==='res').data;
    assert.deepEqual(sent.st.map(row=>row[1]),areas);
    deliver(h,g);
    assert.deepEqual(copy(g.oldMatch.result),result);
    assert.equal(g.oldMatch.state,'judge');
    assert.deepEqual(g.oldMatch.actors.map(a=>g.turfPoints(a.stats.turf)),[100,199]);
    assert.deepEqual(g.oldMatch.actors.map(a=>[a.stats.splats,a.stats.deaths]),[[2,3],[3,4]]);
    assert.deepEqual(h.oldMatch.actors.map(a=>a.stats.turf),areas,'only the result snapshot transmission changes');
  } finally { await finish(h,g); }
});
