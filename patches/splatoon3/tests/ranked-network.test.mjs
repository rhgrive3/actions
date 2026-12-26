import { commitOwnerTick } from '../../network-replication/owner-tick-receipt.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {RankedEngine} from '../runtime/ranked/engine.mjs';
import {installRankedNetwork} from '../runtime/ranked/network.mjs';
import {OWNER_CLOCK_VERSION} from '../../network-replication/owner-clock.mjs';
const stage={id:'network-stage',zones:[{center:[0,0,0],size:[6,6]}],tower:{path:[[0,0,-10],[0,0,0],[0,0,10]],centerIndex:1,checkpoints:[[],[]],speed:1.2,halfSize:1.4},rainmaker:{center:[0,0,0],goals:[[0,0,10],[0,0,-10]],checkpoints:[[[0,0,5]],[[0,0,-5]]],retreatZ:[-8,8]},clams:{spawns:[[0,0,0]],goals:[[0,0,10],[0,0,-10]]}};
function setup(mode='zones',host=false){
 const packets=[];
 class NetMatch{constructor(){this.myId=host?'host':'guest';this.s={hostId:'host',isHost:host,tr:{broadcast:d=>packets.push(d)}};this.cfg={id:'match-1'};this.match={mode,state:'playing',follower:!host,ranked:new RankedEngine(mode,stage),rankedGains:[0,0],rankedBarrierHits:[],actors:[],playRankedEvents:e=>{this.events=e;}};}get isHost(){return this.s.isHost;}_sendNow(d){packets.push(d);}_sendTick(){this.s.tr.broadcast({k:'t'});}onMessage(from,d){this.native={from,d};if(d.k==='t'&&!this.rejectTick)commitOwnerTick(this,from,d,d.e||[],this.match.actors.filter(a=>a.owner===from));}_hostClock(){}onLeave(){}dispose(){}}
 const G={time:2,netm:null};installRankedNetwork({NetMatch,G,emit(){}});const nm=G.netm=new NetMatch();return{nm,G,packets};
}
function packet(nm,e,k='t'){return{k,rk:{match:nm.cfg.id,host:nm.s.hostId,state:e.snapshot(),gains:[0,0]}};}
test('wrong clock epoch and match reject before native dispatch or floor probes; accepted rows keep the input packet',()=>{
 const {nm}=setup('zones',true);let probes=0;
 const actor={nid:7,owner:'guest',remote:true,alive:true,team:1,pos:[0,0,0],net:{lastLife:0,buf:[]}};
 nm.match.actors=[actor];nm.byNid=new Map([[7,actor]]);nm.s.ownerClockVersion=OWNER_CLOCK_VERSION;
 nm.match.rankedWorld={floorAt(){probes++;return 0;}};
 const row=Array(21).fill(0);row[0]=7;row[10]=17;
 for(const extra of [{oc:'wrong'},{oc:OWNER_CLOCK_VERSION,ocm:'wrong'}]){
  nm.native=null;nm.onMessage('guest',{k:'t',ts:1,a:[row],...extra});assert.equal(nm.native,null);assert.equal(probes,0);
 }
 const accepted={k:'t',ts:1,a:[row],oc:OWNER_CLOCK_VERSION,ocm:'match-1'};
 nm.onMessage('guest',accepted);assert.equal(nm.native.d,accepted);assert.equal(probes,1);
 const foreign=[99,...row.slice(1)],mixed={...accepted,a:[row,foreign]};
 // Two known actors permit a two-row packet, but the second row belongs to
 // another peer. Only that rejected row causes a replacement packet/array.
 nm.byNid.set(99,{nid:99,owner:'other',remote:true});
 nm.onMessage('guest',mixed);assert.notEqual(nm.native.d,mixed);assert.deepEqual(nm.native.d.a,[row]);assert.equal(mixed.a.length,2);
});
test('ranked actor ticks and host-migration state restore; another sender, match, malformed state and stale revisions cannot mutate authority',()=>{
 const {nm}=setup(),host=new RankedEngine('zones',stage);host.setCount(0,60);host.revision=50;
 nm.onMessage('intruder',packet(nm,host));assert.equal(nm.match.ranked.counts[0],100);
 nm.onMessage('host',packet(nm,host));assert.equal(nm.match.ranked.counts[0],60);
 const old=new RankedEngine('zones',stage);nm.onMessage('host',packet(nm,old,'st'));assert.equal(nm.match.ranked.counts[0],60);
 const wrong=packet(nm,host);wrong.rk.match='another-match';nm.onMessage('host',wrong);assert.equal(nm.match.ranked.counts[0],60);
 const bad=packet(nm,host);bad.rk.state.rule={};bad.rk.state.counts=[1,100];nm.onMessage('host',bad);assert.equal(nm.match.ranked.counts[0],60);
 host.revision++;host.setCount(0,55);nm.onMessage('host',packet(nm,host,'rkstate'));assert.equal(nm.match.ranked.counts[0],55);
});
test('throw edges belong to the submitting actor owner and cannot be replayed',()=>{
 const{nm}=setup('clams',true);nm.match.actors=[{nid:7,owner:'guest',alive:true,team:1,net:{lastLife:0}}];
 nm.byNid=new Map([[7,nm.match.actors[0]]]); // Same native actor and admitted life in this modeled test.
 const d={k:'t',rki:{match:'match-1',id:'7',seq:1,fire:false,throw:true,aim:[0,0,1]}};
 nm.onMessage('intruder',d);assert.equal(nm.rankedInputs,undefined);
 nm.onMessage('guest',d);assert.equal(nm.rankedInputs.get('7').throw,true);nm.rankedInputs.get('7').throw=false;
 nm.onMessage('guest',d);assert.equal(nm.rankedInputs.get('7').throw,false);
});
test('host departure drops the objective and the promoted host broadcasts its retained state',()=>{
 const{nm,packets}=setup('rainmaker');nm.match.actors=[{nid:4,owner:'old-host',team:0}];
 nm.match.ranked.rule.state.carrier='4';nm.match.ranked.rule.state.carrierTeam=0;nm.match.ranked.rule.state.barrier.active=false;
 nm.s.hostId='guest';nm.s.isHost=true;nm.onLeave('old-host',true);
 assert.equal(nm.match.ranked.rule.state.carrier,null);assert.equal(nm.match.follower,false);assert.equal(packets.at(-1).k,'rkstate');assert.equal(packets.at(-1).rk.host,'guest');
});
test('render-rate-sized intervals produce identical ranked counts and regulation elapsed time',()=>{
 for(const mode of ['zones','tower','rainmaker','clams']){
  const results=[];
  for(const hz of [30,60,120,144]){
   const e=new RankedEngine(mode,stage);const frame={actors:[],inputs:{},zoneCoverage:[[1,0]],floorAt:()=>0};
   for(let i=0;i<hz*6;i++)e.update(1/hz,frame);
   results.push({counts:e.counts,penalties:e.penalties,time:Math.round(e.time*1e6),elapsed:Math.round(e.elapsed*1e6)});
  }
  for(const r of results)assert.deepEqual(r,results[0],mode);
 }
});

test('unrelated and rejected parent packets cannot publish ranked input or host state',()=>{
 const {nm}=setup('clams',true);const actor={nid:7,owner:'guest',alive:true,team:1,net:{lastLife:0}};
 nm.match.actors=[actor];nm.byNid=new Map([[7,actor]]);
 const rki={match:'match-1',id:'7',seq:1,fire:true,throw:true,aim:[0,0,1]};
 for(const k of ['unknown','hit','wc']){nm.onMessage('guest',{k,rki});assert.equal(nm.rankedInputs?.size||0,0);}
 nm.rejectTick=true;nm.onMessage('guest',{k:'t',rki});assert.equal(nm.rankedInputs?.size||0,0);
 nm.rejectTick=false;nm.onMessage('guest',{k:'t',rki});assert.equal(nm.rankedInputs.get('7').throw,true);
 const guest=setup().nm,host=new RankedEngine('zones',stage);host.setCount(0,40);host.revision=60;
 guest.onMessage('host',packet(guest,host,'unknown'));assert.equal(guest.match.ranked.counts[0],100);
 guest.rejectTick=true;guest.onMessage('host',packet(guest,host));assert.equal(guest.match.ranked.counts[0],100);
 guest.rejectTick=false;guest.onMessage('host',packet(guest,host));assert.equal(guest.match.ranked.counts[0],40);
});

function sendRankedEvents(guest, seq, events) {
  const packet = JSON.parse(JSON.stringify({ k: 'rkevent', match: guest.cfg.id, seq, events }));
  guest.onMessage('host', packet);
}

test('guest receives both owned and neutral tower-capture notifications from rule output', () => {
  const { nm: guest } = setup('tower');
  const host = new RankedEngine('tower', stage);
  const dt = 1 / 60;
  const rider = { id: 'rider', team: 0, pos: [0, 0, 0], alive: true, grounded: true };
  host.update(dt, { actors: [rider] });
  const capture = host.events.find(event => event.kind === 'tower-capture');
  assert.equal(capture?.team, 0);
  sendRankedEvents(guest, 1, [capture]);
  assert.deepEqual(guest.events, [capture]);
  host.events.length = 0;
  for (let i = 0; i < 301; i++) host.update(dt, { actors: [] });
  const neutral = host.events.find(event => event.kind === 'tower-capture');
  assert.equal(neutral?.team, -1);
  sendRankedEvents(guest, 2, [neutral]);
  assert.deepEqual(guest.events, [neutral]);
  assert.equal(guest.rankedEventSeq, 2);
});

test('a small clam expiry preserves the valid basket notification in the same host tick', () => {
  const { nm: guest } = setup('clams');
  const host = new RankedEngine('clams', stage);
  const dt = 1 / 60;
  const dropper = { id: 'dropper', team: 1, pos: [6, 0, 4], alive: true, grounded: true };
  const thrower = { id: 'thrower', team: 0, pos: [0, 0, 9.2], alive: true, grounded: true };
  host.update(dt, { actors: [dropper, thrower] });
  host.rule.state.inventories.dropper = { team: 1, small: 1, power: false };
  host.rule.removeActor(dropper.id);
  assert.ok(host.events.some(event => event.kind === 'clam-drop' && event.clamKind === 'small'));
  for (let i = 0; i < 598; i++) host.update(dt, { actors: [] });
  host.rule.state.inventories.thrower = { team: 0, small: 0, power: true };
  host.update(dt, { actors: [thrower], inputs: { thrower: { throw: true, aim: [0, 0, 1] } } });
  host.events.length = 0;
  host.update(dt, { actors: [thrower] });
  const wire = host.events.filter(event => event.kind !== 'special-gain');
  assert.deepEqual(wire.map(event => [event.kind, event.team]), [
    ['clam-expire', null], ['clam-barrier-drill', 0],
  ]);
  sendRankedEvents(guest, 1, wire);
  assert.deepEqual(guest.events, wire);
  assert.equal(guest.rankedEventSeq, 1);
});

test('event-specific neutral values do not become team IDs for other notifications', () => {
  const { nm: guest } = setup('clams');
  const drill = { kind: 'clam-barrier-drill', team: 0, at: 10, pos: [0, 0, 10], seconds: 1.2 };
  const invalid = [
    { kind: 'tower-capture', team: null },
    { kind: 'tower-capture', team: 2 },
    { kind: 'clam-expire', team: -1, clamKind: 'small' },
    { kind: 'clam-expire', team: null, clamKind: 'power' },
    { kind: 'clam-throw', team: null, clamKind: 'small' },
    { kind: 'lead', team: -1 },
    { kind: 'lead', team: '0' },
  ];
  for (const event of invalid) {
    sendRankedEvents(guest, 1, [drill, { at: 10, ...event }]);
    assert.equal(guest.events, undefined);
    assert.equal(guest.rankedEventSeq, undefined);
  }
  sendRankedEvents(guest, 1, [drill]);
  assert.deepEqual(guest.events, [drill]);
});
