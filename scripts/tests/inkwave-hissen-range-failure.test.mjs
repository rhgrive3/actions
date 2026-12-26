import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {enterRangeFromMenu} from '../lib/inkwave-range-menu-entry.mjs';
import {hissenEntryEvidence, hissenEnteredPageErrors, inspectHissenEntry, readHissenEntryFailure, restoreHissenObserver} from '../lib/inkwave-hissen-range-failure.mjs';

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


test('entry success with an earlier page error keeps only bounded diagnostic categories',()=>{
  const evidence=hissenEntryEvidence();
  assert.equal(hissenEnteredPageErrors(evidence),null);
  evidence.progress({gestures:[{type:'click',trusted:true},{type:'click',trusted:true}]});
  let firstErrors=0;
  for(let i=0;i<260;i++)if(evidence.uncaughtPageError(new TypeError('do not record error contents')))firstErrors++;
  assert.equal(evidence.uncaughtPageError({name:'private arbitrary name',message:'private data'}),false);
  assert.equal(firstErrors,1,'only one failure marker survives a page error storm');
  const report=hissenEnteredPageErrors(evidence);
  assert.equal(report.reason,'entry-page-error');
  assert.equal(report.trustedClicks,2);
  assert.equal(report.counters.uncaughtPageError,255);
  assert.deepEqual(report.pageErrorKinds,{TypeError:255,ReferenceError:0,RangeError:0,SyntaxError:0,Error:0,other:1});
  assert.doesNotMatch(JSON.stringify(report),/private|do not record/);
});

test('stalled entry has a bounded probe and does not reenter the page to restore the observer',async()=>{
  const evidence=hissenEntryEvidence();
  let evaluations=0;
  const page={evaluate:()=>{evaluations++;return new Promise(()=>{});}};
  const failure=await readHissenEntryFailure(page,evidence,{name:'TimeoutError'},5);
  assert.equal(failure.state,null);
  assert.equal(await restoreHissenObserver(page,undefined,5),null);
  assert.equal(evaluations,1);
  assert.equal(await restoreHissenObserver(page,{route:['range']},5),null);
  assert.equal(evaluations,2);
  const healthy={evaluate:fn=>vm.runInNewContext('('+fn.toString()+')()', {window:{__iwHissenObservation:{restore:()=>true}}})};
  assert.equal(await restoreHissenObserver(healthy,{route:['range']},5),true);
});

test('action deadline after click is recorded as a timeout',async t=>{
  t.mock.timers.enable({apis:['Date'],now:100});
  const page={
    goto:async()=>{}, waitForFunction:async()=>{}, evaluate:async()=>null,
    locator:()=>({click:async()=>t.mock.timers.tick(11)}),
  };
  let caught;
  try { await enterRangeFromMenu(page,'http://127.0.0.1',{timeout:10}); } catch(error) { caught=error; }
  assert.match(caught?.message ?? '',/Range menu action deadline exceeded/);
  assert.equal((await readHissenEntryFailure(page,hissenEntryEvidence(),caught)).reason,'timeout');
});

test('Hissen uses the same shared timeout as main and does not admit failed evidence',()=>{
  const s=readFileSync(new URL('../check-inkwave-trislosher-native-matched.mjs',import.meta.url),'utf8');
  const entry=s.match(/result\.entry=await enterRangeFromMenu\([^\n]+/)?.[0] ?? '';
  assert.match(entry,/entryEvidence\?\.progress\(r\)/);
  assert.doesNotMatch(entry,/\btimeout\s*:/);
  const shared=readFileSync(new URL('../lib/inkwave-range-menu-entry.mjs',import.meta.url),'utf8');
  assert.match(shared,/timeout=240000/);
  assert.match(s,/if \(!result\.entry && entryPage\)[^\n]+readHissenEntryFailure/);
  assert.match(s,/entryEvidence\.uncaughtPageError\(e\)/);
  assert.match(s,/if\(entryErrors\)result\.entryDiagnostics=entryErrors;/);
  assert.match(s,/restoreHissenObserver\(entryPage,result\.entry\)/);
  assert.match(s,/throw error;/);
  assert.match(s,/assert\.equal\(result\.errors\.length,0/);
});

