import test from 'node:test';
import assert from 'node:assert/strict';
import {World,makeBuild,REV_A,REV_B} from './worker-fixture.mjs';

const rel=(rev,file)=>`_versions/${rev}/${file}`;
const parent='import "./dep.mjs";';
const pair=()=>[
  makeBuild(REV_A,{'parent.mjs':parent,'dep.mjs':'export const rev="A";'}),
  makeBuild(REV_B,{'parent.mjs':parent,'dep.mjs':'export const rev="B";'})
];

test('verified reuse drops only the previous final URL and transport headers',async()=>{
  const [a,b]=pair(),world=new World();
  world.serve(a);
  world.route(rel(REV_A,'parent.mjs'),parent,200,{'content-type':'text/javascript; charset=utf-8',
    'content-encoding':'gzip','content-length':'75','content-security-policy':'default-src \'none\''});
  const old=world.worker(a);await old.install();await old.activate();
  world.serve(b);world.resetStats();
  const next=world.worker(b);await next.install();await next.activate();
  assert.equal(world.fetches.filter(x=>x.url.endsWith(rel(REV_B,'parent.mjs'))).length,0,'unchanged body is still reused');
  assert.equal(world.fetches.filter(x=>x.url.endsWith(rel(REV_B,'dep.mjs'))).length,1,'changed sibling fetched');
  world.offline=true;world.resetStats();
  const get=(revision,file)=>next.request(rel(revision,file));
  const {response}=await get(REV_B,'parent.mjs');
  assert.equal(response.url,'','synthetic response delegates the base to the matched request');
  assert.equal(response.headers.get('content-type'),'text/javascript; charset=utf-8');
  assert.equal(response.headers.get('content-security-policy'),"default-src 'none'");
  assert.equal(response.headers.get('content-encoding'),null);
  assert.equal(response.headers.get('content-length'),null);
  assert.equal(await response.text(),parent);
  assert.equal(await (await get(REV_B,'dep.mjs')).response.text(),'export const rev="B";');
  const prior=await get(REV_A,'parent.mjs');
  assert.equal(prior.response.url,world.url(rel(REV_A,'parent.mjs')));
  assert.equal(await prior.response.text(),parent);
  assert.equal(world.fetches.length,0);
  assert.equal(world.puts.length,0,'no repeated CacheStorage writes in normal asset delivery');
});

test('older CacheStorage entries are normalized on active and retained reads',async()=>{
  const [a,b]=pair(),world=new World();
  world.serve(a);const prior=world.worker(a);await prior.install();await prior.activate();
  world.serve(b);const active=world.worker(b);await active.install();await active.activate();
  // Model snapshots written by the pre-fix implementation (different URL list).
  const rows=revision=>[...world.maps].find(([name])=>name.endsWith(revision))[1];
  for(const [revision,wrong] of [[REV_A,REV_B],[REV_B,REV_A]]){
    const key=world.url(rel(revision,'parent.mjs'));
    rows(revision).get(key).responseUrl=world.url(rel(wrong,'parent.mjs'));
  }
  world.offline=true;world.resetStats();
  for(const revision of [REV_A,REV_B]){
    const {response}=await active.request(rel(revision,'parent.mjs'));
    assert.equal(response.url,'');assert.equal(await response.text(),parent);
  }
  assert.equal(world.fetches.length,0);
  assert.equal(world.puts.length,0,'read repair wraps each response without rewriting accepted snapshots');
});

test('HEAD, Range and cross-origin asset requests bypass CacheStorage',async()=>{
  const [a]=pair(),world=new World();world.serve(a);
  const worker=world.worker(a);await worker.install();await worker.activate();world.resetStats();
  const requests=[
    worker.request(rel(REV_A,'parent.mjs'),{method:'HEAD'}),
    worker.request(rel(REV_A,'parent.mjs'),{headers:{range:'bytes=0-5'}}),
    worker.request('https://outside.example/'+rel(REV_A,'parent.mjs'))
  ];
  for (const request of requests) assert.equal((await request).handled,false);
  assert.equal(world.fetches.length,3);
  assert.equal(world.puts.length,0);
});
