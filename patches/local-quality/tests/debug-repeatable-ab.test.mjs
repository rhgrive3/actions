import test from 'node:test';
import assert from 'node:assert/strict';
import {plan,rng,seededCall,tickSeed,stats,compare,FACTORS,ackBarrier} from '../../../inkwave-public/src/dev/profile-lab-contract.mjs';
const p=plan({factor:'profiler'}), baseline={revision:'a'.repeat(64),stage:'inkblot',layout:'inkblot',weapon:'shooter',mode:'turf',difficulty:'normal',bots:7,teams:[0,0,0,0,1,1,1,1],roster:['shooter'],viewport:[384,216],quality:'high',frameRate:60,pixelRatio:1,drawingBuffer:[384,216],resolution:'high',shadows:false,bloom:true,worker:false,profiler:true,fire:true,seed:1321,script:'stationary-forward/v1',warm:60,frames:180,dt:1/60,initialState:'hash',initialCamera:[0,1,0],settings:{fov:82},palette:[1,2],cachePolicy:'same',stageData:'native',device:{dpr:1}};
function run(p,tag){const ctx={...baseline,...Object.fromEntries(Object.entries(p.arms[tag]).filter(([,v])=>v!=='device'))};
 if(ctx.resolution==='low'){ctx.pixelRatio=.75;ctx.drawingBuffer=[288,162];}
 return {status:'captured',context:ctx,sampleCount:180,startTick:400,finalTick:580,finalState:'score',checkpoints:['a','b'],metrics:{frameBodyMs:stats(Array.from({length:180},(_,i)=>i+(tag==='A'?0:2)))}};
}
test('fixed scenario and order; reject incomplete/unbounded or invalid inputs',()=>{
 assert.deepEqual(plan({factor:'worker',pairs:4}).armOrder,[['A','B'],['B','A'],['A','B'],['B','A']]);for(const bad of [{factor:'x'},{factor:'worker',pairs:5},{factor:'worker',frames:1},{factor:'worker',warm:-1},{factor:'worker',seed:-1},{factor:'worker',weapon:'../x'}])assert.throws(()=>plan(bad));
});
test('isolated seed is reproducible, varied by tick, restored even on throw',()=>{
 const old=Math.random,seq=()=>[Math.random(),Math.random(),Math.random()];
 assert.deepEqual(seededCall(Math,tickSeed(1321,5),seq),seededCall(Math,tickSeed(1321,5),seq));
 assert.notDeepEqual(seededCall(Math,tickSeed(1321,5),seq),seededCall(Math,tickSeed(1321,6),seq));
 assert.throws(()=>seededCall(Math,0,()=>{throw Error('x')}));assert.equal(Math.random,old);assert.equal(rng(1)(),1015568748/4294967296);
});
for(const factor of FACTORS)test('one allowed difference: '+factor,()=>{
 const q=plan({factor}),a=run(q,'A'),b=run(q,'B');if(factor==='fire')b.finalState='expected-fire-state';
 const c=compare(q,a,b);assert.deepEqual(c.reasons,[]);assert.equal(c.deltaBminusA.frameBodyMs.p95,2);assert.equal(c.deltaBminusA.frameBodyMs.p99,null);
});
test('unknown seed/pixels, second intervention, interrupted input, fallback, and output mismatches cannot become a win',()=>{
 const q=plan({factor:'worker'}),a=run(q,'A');
 for(const [mut,why] of [[r=>r.context.seed=null,'unobserved:seed'],[r=>r.context.worker=false,'requested-not-observed:worker'],[r=>r.context.drawingBuffer[0]=20,'unmatched:drawingBuffer'],[r=>r.context.quality='low','unmatched:quality'],[r=>r.drifts=['effective-fire-command'],'changed:effective-fire-command'],[r=>r.checkpoints=['oops'],'game-state-diverged'],[r=>r.finalState='bad','game-state-diverged'],[r=>r.finalTick=403,'sample-or-tick-count']]){
 const b=structuredClone(run(q,'B'));mut(b);const c=compare(q,a,b);assert.equal(c.status,'invalid');assert.equal(c.deltaBminusA,null);assert.ok(c.reasons.some(x=>x.includes(why)),why);}
 assert.equal(compare(q,a,{status:'unavailable',reason:'unobserved'}).deltaBminusA,null);
});
test('absolutely matched simulation ticks are required even for fire',()=>{
 const q=plan({factor:'fire'}),a=run(q,'A'),b=run(q,'B');b.finalState='expected-fire-state';
 assert.equal(compare(q,a,b).status,'matched');
 const shifted={...b,startTick:b.startTick+1,finalTick:b.finalTick+1};
 assert.notEqual(tickSeed(q.seed,a.startTick),tickSeed(q.seed,shifted.startTick));
 assert.equal(shifted.finalTick-shifted.startTick,q.frames);
 const c=compare(q,a,shifted);
 assert.deepEqual(c.reasons,['unmatched:absolute-ticks']);assert.equal(c.deltaBminusA,null);
 for(const invalid of [-1,2.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'400',undefined]){
   const x=compare(q,{...a,startTick:invalid},{...b,startTick:invalid});
   assert.equal(x.status,'invalid');assert.ok(x.reasons.includes('A:invalid-absolute-tick'));
 }
 const x=compare(q,{...a,finalTick:NaN},{...b,finalTick:NaN});
 assert.ok(x.reasons.includes('A:invalid-absolute-tick'));
});
test('descriptive distribution is exact, unknowns are not zeros',()=>{
 const s=stats([1,2,3,4,5,null,undefined,NaN]);assert.deepEqual(s,{count:5,sampleCount:5,total:15,mean:3,p50:3,p95:5,p99:5,max:5});
 assert.equal(stats([null]).total,null);assert.equal(stats([0]).max,0);
});

test('real dispatch boundary has no 12ms quantization; exact packet, post-owner timestamp, stale/missing/errors/dispose',async()=>{
 const w=new EventTarget(),stats={received:0,state:'running'};let time=4,last=0;
 const message=id=>{const e=new Event('message');e.data={id};w.dispatchEvent(e);};
 w.addEventListener('message',e=>{if(e.data.id){stats.received=e.data.id;time+=.125;}});
 const b=ackBarrier(w,stats,{now:()=>time,timeoutMs:10});const p=b.wait(1);message(1);assert.deepEqual(await p,{id:1,at:4.125});
 message(2);assert.deepEqual(await b.wait(2),{id:2,at:4.25});await assert.rejects(b.wait(1),/skipped/);
 const skip=b.wait(3);message(4);await assert.rejects(skip,/skipped/);
 const failed=b.wait(5);w.dispatchEvent(new Event('error'));await assert.rejects(failed,/delivery-error/);
 await assert.rejects(b.wait(6),/timeout/);const lastP=b.wait(7);b.dispose();await assert.rejects(lastP,/closed/);await assert.rejects(b.wait(7),/invalid/);
});
