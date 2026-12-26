import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './robustness-fixture.mjs';

const prefix='data:image/png;base64,';
const smallPng=prefix+'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9kAAAAASUVORK5CYII=';
const cover=[.6,.4];
const state={k:'st',s:'finish',t:0,fc:cover};
const wire=d=>'b|'+JSON.stringify(d);
const limit=64*1024;
const exact=smallPng+'A'.repeat(limit-wire({...state,fm:smallPng}).length);
// The suffix only exercises the framing boundary; the browser validation uses decoded stage PNGs.

async function setup(){
  const f=await fixture({includeSession:true});
  const hs=f.makeSession('host','host'),gs=f.makeSession('guest','host');
  const tr=new f.Transport(), attempts=[],sent=[];
  const h=f.makeNetMatch(hs),g=f.makeNetMatch(gs);
  hs.match=h;gs.match=g;hs.tr=tr;
  const hm={time:0,state:'finish',mode:'turf',actors:[],s3FinishCoverage:cover};
  const gm={time:.2,state:'playing',mode:'turf',follower:true,actors:[],stateChanges:[],setState(s){this.state=s;this.stateChanges.push(s);}};
  h.bind(hm);g.bind(gm);
  const broadcast=tr.broadcast.bind(tr);
  tr.broadcast=(d)=>{attempts.push(JSON.parse(JSON.stringify(d)));return broadcast(d);};
  tr.ws={readyState:1,bufferedAmount:0,send(s){sent.push(s);g.onMessage('host',JSON.parse(s.slice(2)));}};
  const notify=(snapshot,phase='finish')=>{
    hm.s3FinishMapDataUrl=snapshot;
    f.emit('match:state',{state:phase,match:hm});
  };
  return {f,h,g,hs,gm,hm,tr,attempts,sent,notify};
}

test('finish maps fitting at and below the relay envelope retain byte-exact old wire format',async()=>{
  for(const png of [smallPng,exact]){
    const r=await setup();
    r.notify(png);
    assert.deepEqual(r.sent,[wire({...state,fm:png})]);
    assert.equal(r.attempts.length,1);
    assert.deepEqual(Array.from(r.gm.s3FinishCoverage),cover);
    assert.equal(r.gm.s3FinishMapDataUrl,png);
    assert.deepEqual(r.gm.stateChanges,['finish']);
  }
});
test('one byte over the real envelope sends only the immutable coverage and finish, still accepts one authoritative result',async()=>{
  const r=await setup();
  const oversized=exact+'A';
  assert.equal(wire({...state,fm:oversized}).length,limit+1);
  r.notify(oversized);
  assert.deepEqual(r.attempts,[{...state,fm:oversized},state]);
  assert.deepEqual(r.sent,[wire(state)]);
  assert.equal(r.hm.s3FinishMapDataUrl,oversized);
  assert.deepEqual(Array.from(r.gm.s3FinishCoverage),cover);
  assert.equal(r.gm.s3FinishMapDataUrl,undefined);
  assert.equal(r.gm.time,0);
  assert.deepEqual(r.gm.stateChanges,['finish']);
  r.h.sendResult({mode:'turf',coverage:cover,winner:0});
  const result=r.gm.result;
  r.g.onMessage('host',{k:'st',s:'finish',t:9,fc:[.1,.9]});
  r.g.onMessage('host',{k:'res',mode:'turf',cov:[.1,.9],win:1,st:[]});
  assert.deepEqual(r.gm.stateChanges,['finish','judge']);
  assert.equal(r.gm.result,result);
  assert.equal(r.gm.result.winner,0);
  assert.deepEqual(Array.from(r.gm.result.coverage),cover);
});
test('only verified size rejection retries, not socket unavailability, exceptions, or stale owner',async()=>{
  for(const ws of [null,{readyState:0},{readyState:1,bufferedAmount:512*1024+1}]){
    const r=await setup();
    r.tr.ws=ws;
    r.notify(exact+'A');
    assert.equal(r.attempts.length,1);
    assert.deepEqual(r.sent,[]);
    assert.deepEqual(r.gm.stateChanges,[]);
  }
  const r=await setup();
  r.tr.ws.send=()=>{throw new Error('send failed');};
  assert.throws(()=>r.notify(smallPng),/send failed/);
  assert.equal(r.attempts.length,1);
  const stale=await setup();
  stale.hs.match={};
  stale.notify(exact+'A');
  assert.deepEqual(stale.attempts,[]);
});
test('invalid optional images and other phases retain the existing standalone packets',async()=>{
  const r=await setup();
  r.notify('not an image');
  assert.deepEqual(r.sent,[wire(state)]);
  r.notify(smallPng,'playing');
  assert.equal(r.sent[1],wire({k:'st',s:'playing',t:0}));
});
