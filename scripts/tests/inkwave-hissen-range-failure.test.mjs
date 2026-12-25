import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {hissenEntryEvidence, inspectHissenEntry, readHissenEntryFailure} from '../lib/inkwave-hissen-range-failure.mjs';

const visibleState = W => JSON.parse(JSON.stringify(vm.runInNewContext('('+inspectHissenEntry.toString()+')()', {window:W})));

test('captured startup states separate mode wipe, world commit and an existing unstarted range',()=>{
  const menus={current:'mode',wipe:{busy:true},_starting:true};
  const m={state:'init'},game={menus,match:m};
  const W={__inkwave:game,__G:{mode:'menu',match:m}};
  assert.deepEqual(visibleState(W),{
    game:true,mode:'menu',menu:'mode',wipeBusy:true,startLatched:true,
    hasFlow:false,flowMatchesGame:null,rangeWorld:false,rangeRequested:false,rangeInstalled:false,
    match:'init',contextLost:false,
  });
  Object.assign(game,{_matchFlow:{match:m},layoutId:'range',R:{_contextLost:true}});
  Object.assign(m,{opts:{range:true},range:{}});
  Object.assign(menus,{current:'loading',wipe:{busy:false},_starting:false});
  const state=visibleState(W);
  assert.ok(state.hasFlow && state.flowMatchesGame && state.rangeWorld && state.rangeRequested && state.rangeInstalled && state.contextLost);
  assert.equal(state.match,'init'); assert.equal(state.menu,'loading');
  m.state='playing'; assert.equal(visibleState(W).match,'playing');
  delete W.__inkwave; assert.equal(visibleState(W).game,false);
});

test('failure progress and error counters never retain raw or arbitrary strings',async()=>{
  const e=hissenEntryEvidence();
  e.progress({route:['https://private.invalid'],gestures:[
    {type:'click',trusted:true,secret:'secret'}, {type:'touchend',trusted:true}, {type:'click',trusted:false},
  ]});
  e.consoleError('[inkwave] match start failed Bearer fake-token');
  e.consoleError('https://private.invalid/path');
  e.response(401);e.response(503);e.response(200);
  for(let i=0;i<300;i++)e.requestFailed();
  e.uncaughtPageError();
  const state=visibleState({__inkwave:{menus:{current:'private'}},__G:{mode:'https://private.invalid',match:{state:'some player name'}}});
  const report=await readHissenEntryFailure({evaluate:async()=>state},e,{name:'TimeoutError'});
  assert.deepEqual(report.counters,{requestFailed:255,http4xx:1,http5xx:1,matchStartError:1,consoleOther:1,uncaughtPageError:1});
  assert.equal(report.trustedClicks,1);
  assert.equal(report.reason,'timeout');
  assert.equal(report.state.menu,'other');assert.equal(report.state.mode,'other');assert.equal(report.state.match,'other');
  assert.doesNotMatch(JSON.stringify(report),/private|token|secret|some player/);
});

test('closed or stuck browser evidence does not replace the original test failure',async()=>{
  const e=hissenEntryEvidence();
  const closed=await readHissenEntryFailure({evaluate:()=>{throw Error('secret');}},e,{name:'Other'});
  assert.equal(closed.state,null);assert.equal(closed.reason,'entry-error');
  const blocked=await readHissenEntryFailure({evaluate:()=>new Promise(()=>{})},e,{name:'TimeoutError'},5);
  assert.equal(blocked.state,null);assert.equal(blocked.reason,'timeout');
});

test('Hissen retains its ordinary trusted entry deadline and does not admit failed evidence',()=>{
  const s=readFileSync(new URL('../check-inkwave-trislosher-native-matched.mjs',import.meta.url),'utf8');
  assert.match(s,/enterRangeFromMenu\(page,[^;\n]+timeout:120000/);
  assert.match(s,/if \(!result\.entry && entryPage\)[^\n]+readHissenEntryFailure/);
  assert.match(s,/throw error;/);
  assert.match(s,/assert\.equal\(result\.errors\.length,0/);
});

