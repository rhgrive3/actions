import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import{createRecoveryFixture as fixture,loadDockRebuild,readRuntime,EMITTED}from'./native-world-recovery-fixture.mjs';
import {lastNativeContextLoss} from '../runtime/native-gpu-budget.mjs';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function writeReceipt(name,value){console.log('RECOVERY_RECEIPT '+JSON.stringify(value));if(process.env.RECOVERY_RECEIPT_DIR){fs.mkdirSync(process.env.RECOVERY_RECEIPT_DIR,{recursive:true});fs.writeFileSync(path.join(process.env.RECOVERY_RECEIPT_DIR,name),JSON.stringify(value,null,2)+'\n');}}
const rows=[];const fail=extra=>({shadow:0,env:0,palette:0,minimap:0,...extra});
test('cancelled native shader warm does not hold the next stage or the detached world',async()=>{
 for(const stalledCall of [1,2]){
  let rejectCompile, reached;
  const entered=new Promise(resolve=>{reached=resolve;});
  const f=await fixture(fail(),{modify({G}){
   let compileCalls=0;
   G.renderer.compileAsync=()=>{
    if(++compileCalls!==stalledCall)return Promise.resolve();
    return new Promise((_,reject)=>{rejectCompile=reject;reached();});
   };
  }});
  const first=f.build(f.game,{id:'first',name:'First'},()=>f.game.mapDef?.id!=='second');
  await entered;
  const second=f.build(f.game,{id:'second',name:'Second'},()=>true);
  let timer;
  try {
   const testTimeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('next stage hung on cancelled shader warm')),1000);});
   await Promise.race([Promise.all([first,second]),testTimeout]);
   assert.equal(f.game.mapDef.id,'second');
   assert.equal(f.counters.newDisplay,1,'only the cancelled, detached display was disposed');
   assert.equal(f.counters.newPaint,1,'only the cancelled paint atlas was disposed');
  } finally {
   clearTimeout(timer);
   rejectCompile(new DOMException('late compile rejection from cancelled stage','AbortError'));
   await Promise.allSettled([first,second]);
  }
 }
});

test('touch profile reaches native loader before expensive source conversion',async()=>{
 const run=async(touch)=>{
  let seen;
  const f=await fixture(fail(),{modify({mock}){
   const original=mock.loadNativeData;
   mock.loadNativeData=async(id,signal,options)=>{seen=options;return original(id,signal);};
  }});
  f.game.mobile.touch=touch;
  const error=await invoke(f);
  assert.equal(error,undefined);
  assert.equal(seen?.constrained,touch,'main-thread touch profile must reach source loader');
 };
 await run(true);
 await run(false);
});
async function invoke(f,current=()=>true){let error;try{await f.build(f.game,{id:'native-test',name:'Native'},current);}catch(e){error=e;}return error;}
function clean(f){for(const key of ['newPaint','newDisplay','newMesh','newMat','statusClose'])assert.equal(f.counters[key],1,key);assert.equal(f.counters.old,0);assert.equal(f.G.paint,f.oldPaint);assert.equal(f.game.nativeWorld,f.oldWorld);}
function record(name,f,error,extra={}){rows.push({name,error:error?.message,fatal:!!f.game._nativeWorldRecoveryFatal,frozen:!!f.game.frozen,counters:{...f.counters},...extra});}
for(const phase of ['shadow','env','palette','minimap'])test('recoverable '+phase+' failure retains old world and retry',async()=>{const f=await fixture(fail({[phase]:1}));f.G.teamColors=[{}];const e=await invoke(f);assert.match(e.message,new RegExp(phase+' injected'));clean(f);assert.equal(f.game._nativeWorldRecoveryFatal,undefined);assert.equal(f.game.frozen,undefined);assert.equal(f.counters.dialog,undefined);record('recoverable-'+phase,f,e);await f.build(f.game,{id:'native-test',name:'Native'},()=>true);assert.equal(f.game.layoutId,'native-test');assert.notEqual(f.G.paint,f.oldPaint);});
test('rollback minimap fault preserves original error and independently cleans candidate',async()=>{const recovery=Error('old minimap activation failed'),f=await fixture(fail({shadow:1}));f.oldMinimap.activate=()=>{throw recovery;};const e=await invoke(f);assert.equal(e.message,'shadow injected');clean(f);assert.equal(f.game._nativeWorldRecoveryFatal.error,e);assert.equal(f.game._nativeWorldRecoveryFatal.recoveryErrors[0],recovery);assert.equal(f.game.frozen,true);assert.equal(f.counters.dialog,1);record('rollback-minimap',f,e);});
test('actual nontransactional dock rebuild double failure becomes terminal',async()=>{const method=await loadDockRebuild();const f=await fixture(fail()),primary=Error('dock publish failure'),secondary=Error('dock rollback failure');let calls=0,geometry=0,material=0,mesh=0;const objects=new Set(),dock={isInstancedMesh:true,geometry:{dispose(){geometry++;}},material:{dispose(){material++;}},dispose(){mesh++;}};objects.add(dock);Object.assign(f.G.env,{root:{remove(o){objects.delete(o);}},pilings:dock,dockProps:null,moored:[],_rebuildDock:method,_buildDock(){throw ++calls===1?primary:secondary;},rebuildForArena(bounds){this.bounds=bounds;this._rebuildDock();}});const e=await invoke(f);assert.equal(e,primary);clean(f);assert.equal(f.game.frozen,true);assert.equal(f.game._nativeWorldRecoveryFatal.recoveryErrors[0],secondary);assert.equal(f.counters.dialog,1);assert.equal(calls,2);assert.equal(f.G.env.pilings,dock);assert.equal(objects.has(dock),false);assert.deepEqual([geometry,material,mesh],[2,2,2]);record('dock-double-allocation',f,e,{calls,geometryDisposes:geometry,materialDisposes:material,meshDisposes:mesh,deadEnvironmentReferenceRemains:true,scope:'Terminal freeze, not Environment transaction repair'});});
test('all recovery operations attempted and original error retained',async()=>{const f=await fixture(fail({shadow:2,env:0,palette:1}));f.G.teamColors=[{}];let envCalls=0;f.G.env.rebuildForArena=()=>{if(++envCalls===2)throw Error('env restore failed');};f.oldMinimap.activate=()=>{throw Error('minimap restore failed');};const e=await invoke(f);clean(f);assert.equal(e.message,'shadow injected');assert.deepEqual(Array.from(f.game._nativeWorldRecoveryFatal.recoveryErrors,x=>x.message),['minimap restore failed','env restore failed','shadow injected','palette injected']);assert.equal(f.counters.dialog,1);record('four-recovery-faults',f,e,{recoveryMessages:Array.from(f.game._nativeWorldRecoveryFatal.recoveryErrors,x=>x.message)});});
test('candidate disposal failures do not skip siblings or replace original error',async()=>{const f=await fixture(fail({shadow:1}),{materialDispose(){throw Error('material dispose');},modify({mock,counters}){const display=mock.nativeDisplay;mock.nativeDisplay=(...args)=>{const d=display(...args),dispose=d.dispose;d.dispose=()=>{dispose();throw Error('display dispose');};return d;};const Paint=mock.PaintSystem;mock.PaintSystem=class extends Paint{dispose(){super.dispose();throw Error('paint dispose');}};const Mesh=mock.NativeInkMesh;mock.NativeInkMesh=class extends Mesh{dispose(){super.dispose();throw Error('mesh dispose');}};}});const e=await invoke(f);clean(f);assert.equal(e.message,'shadow injected');assert.equal(f.game.frozen,undefined);record('candidate-disposal-faults',f,e);});
test('dialog and loading-status errors cannot replace original publication error',async()=>{const f=await fixture(fail({shadow:1}),{dialog(){throw Error('dialog blocked');},statusClose(){throw Error('status close failed');}});f.oldMinimap.activate=()=>{throw Error('minimap recovery');};const e=await invoke(f);clean(f);assert.equal(e.message,'shadow injected');assert.equal(f.game.frozen,true);record('dialog-and-status-faults',f,e);});
test('status close failure after successful commit does not roll back or reject live world',async()=>{const f=await fixture(fail(),{statusClose(){throw Error('status close failed');}});assert.equal(await invoke(f),undefined);assert.notEqual(f.G.paint,f.oldPaint);assert.equal(f.game.frozen,undefined);assert.equal(f.counters.old>0,true);assert.equal(f.counters.newPaint,0);record('successful-commit-status-close',f);});
test('publication cancellation cleans candidate, preserves old playable world',async()=>{const f=await fixture(fail());let current=true;f.game._shadowRoots=()=>{current=false;};assert.equal(await invoke(f,()=>current),undefined);clean(f);assert.equal(f.game.frozen,undefined);record('publication-cancel',f);});
test('cancelled flow with failed recovery still latches terminal state',async()=>{const f=await fixture(fail());let current=true;f.game._shadowRoots=()=>{current=false;};f.oldMinimap.activate=()=>{throw Error('cancelled recovery failed');};assert.equal(await invoke(f,()=>current),undefined);clean(f);assert.equal(f.game.frozen,true);assert.equal(f.game._nativeWorldRecoveryFatal.error.name,'AbortError');record('cancelled-fatal-recovery',f);});
test('a detached native load records both the pending stage and the old published stage', async () => {
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  try {
    for(const oldStage of ['museum','legacy-lobby',null]){
      const values=new Map(),store={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}; Object.defineProperty(globalThis,'localStorage',{configurable:true,value:store});
      let fireLoss,releaseLoad;
      const gate=new Promise(resolve=>{releaseLoad=resolve;});
      const f=await fixture(fail(),{modify({mock,G}){
        G.level=oldStage?{native:oldStage==='museum',layout:{id:oldStage}}:null;
        G.renderer.domElement=new EventTarget();
        fireLoss=()=>G.renderer.domElement.dispatchEvent(new Event('webglcontextlost'));
        const Base=mock.NativeLevel;
        mock.NativeLevel=class extends Base {
          constructor(data){super();this.native=true;this.layout={id:data.manifest.id};}
        };
        mock.loadNativeData=async id=>{await gate;return {manifest:{id,geometry:{vertices:3,triangles:1}}};};
      }});
      const pending=f.build(f.game,{id:'inkblot',name:'Inkblot'},()=>true);
      try{
        fireLoss();
        const {stage,publishedStage,pendingStage,stagePhase,tier}=lastNativeContextLoss(store);
        assert.deepEqual([stage,publishedStage,pendingStage,stagePhase,tier],[oldStage,oldStage,'inkblot','loading',1]);
      }finally{
        releaseLoad();
        await assert.rejects(pending,/graphics were interrupted during loading/);
      }
      // A lost candidate cannot publish. Only a subsequent healthy load can.
      await f.build(f.game,{id:'inkblot',name:'Inkblot'},()=>true);
      fireLoss();
      const {stage,publishedStage,pendingStage,stagePhase,tier}=lastNativeContextLoss(store);
      assert.deepEqual([stage,publishedStage,pendingStage,stagePhase,tier],['inkblot','inkblot',null,'published',2]);
    }
  } finally{
    if(previous)Object.defineProperty(globalThis,'localStorage',previous);else delete globalThis.localStorage;
  }
});

test.after(()=>writeReceipt('fault-results.json',{runtimeSha256:hash(readRuntime('native-world.mjs')),lane:EMITTED?'emitted':'source',rows,scope:'Exact selected production modules with synthetic allocation/rollback failures; no GPU-device validation'}));
