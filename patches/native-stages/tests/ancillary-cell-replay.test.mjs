// #1671: settled ancillary pieces replay only their non-miss cells on later
// drip ticks. Compare every claim with the frozen pre-change composition.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {adaptNativeStages} from '../adapter.mjs';
import {nativePieceHasInterior,nativeAncillaryCanClaim,nativeAncillaryMaskFind,nativeAncillaryMaskStore,nativeAncillaryMaskReplace,nativeSettledAncillarySlot,nativeSettledAncillaryMatches,nativeStoreSettledAncillary} from '../runtime/native-paint.mjs';
const load=source=>import('data:text/javascript;base64,'+Buffer.from(source.replace(/from '(\.\/[^']+)'/g, (_, rel) => 'from ' + JSON.stringify(new URL('../../splatoon3/runtime/' + rel, import.meta.url).href))).toString('base64'));
const oracle=await load(fs.readFileSync(new URL('./fixtures/paint-ownership-native-b77b51d.mjs.txt',import.meta.url),'utf8'));
const current=adaptNativeStages('patches/splatoon3/runtime/paint-ownership.mjs',fs.readFileSync(new URL('../../splatoon3/runtime/paint-ownership.mjs',import.meta.url),'utf8'))
 .replace(/import .*native-paint.*;\n/,[nativePieceHasInterior,nativeAncillaryCanClaim,nativeAncillaryMaskFind,nativeAncillaryMaskStore,nativeAncillaryMaskReplace,nativeSettledAncillarySlot,nativeSettledAncillaryMatches,nativeStoreSettledAncillary].map(f=>f.toString()).join('\n')+'\n');
const exports='\nexport {claimAncillaryCells,ensureOwnershipState};';
const subject=await load(current+exports);
const cacheCall='const cache = cellCacheSlot(paint, g, n, n2, tn, dT, face, piece);';
assert.equal(current.split(cacheCall).length,2);
const unreplayed=await load(current.replace(cacheCall,'const cache = null;')+exports);
const contract={kind:{speck:7},shapes:[[5,0,0,3],[3,0,0,2],[7,0,0,4],[10,0,0,5],[3,0,0,2],[2,0,0,1],[0,0,0,0],[0,0,0,0]],reach:[2.8,3,2.8,2.8,3,2.8,1,1],dripReach:3.9};
const CELLS=48*48;
function paint(mod,native=true){const p={level:{native},grid:new Uint8Array(CELLS*24),dead:new Uint8Array(CELLS*24),counts:[0,0],version:0};mod.ensureOwnershipState(p);for(let i=0;i<p.dead.length;i+=11)p.dead[i]=1;return p;}
// Native charts: many small wall/floor faces sharing planes and directions.
function faces(){return Array.from({length:24},(_,i)=>({atlas:{ppm:i%3?4.096:3.2768},su:12,sv:12,nu:48,nv:48,cu:.25,cv:.25,grid:i*CELLS,wall:i%4!==0,turf:i%4===0}));}
function entries(fs,R,seed){const out=[];fs.forEach((f,i)=>out.push(f,3+(i%5)*.7+seed,6+(i%3)*.9,(i%4)*R*.07,i%2?.6:0,i%2?.8:0,i%2?.35:0));return out;}
function same(a,b,label){assert.deepEqual(b.grid,a.grid,label+' grid');assert.deepEqual(b._paintOwnershipOrder,a._paintOwnershipOrder,label+' order');assert.deepEqual(b.counts,a.counts,label+' counts');assert.equal(b.version,a.version,label+' version');}
function run(native, stress=false){
 const comparison=stress?unreplayed:oracle;
 const a=paint(comparison,native),b=paint(subject,native),fs=faces();let calls=0,replayable=0;
 for(const p of [a,b])p._paintOrderRecords.push({local:true,seq:1},{local:true,seq:2},{local:true,seq:3});
 for(const [R,seed,kind] of [[2.5,.31,3],[3.74,.77,3],[5,.05,3],[1.2,.5,2]]){
  const ga={R,seed,kind,team:0,paintOrder:stress?0:2,entries:entries(fs,R,seed),dripDur:3.3,dur:.27,age:0},gb={...ga,entries:ga.entries.slice()};
  for(let tick=0;tick<200;tick++){
   const age=tick/60,tn=Math.min(3,age/ga.dur),dT=1-Math.pow(1-Math.min(1,age/ga.dripDur),2.2);ga.age=gb.age=age;
   // Out-of-band array writes are a cache stress test, not a game reset.
   // Compare them to the same current claimant without cell replay.
   if(stress&&tick===70)for(const p of [a,b])for(let k=0;k<p.grid.length;k+=5){p.grid[k]=2;p._paintOwnershipOrder[k]=3;}
   if(stress&&tick===90)for(const p of [a,b])for(let k=1;k<p.grid.length;k+=9){p.grid[k]=0;p._paintOwnershipOrder[k]=0;}
   if(stress&&tick===110)for(const p of [a,b])for(let k=2;k<p.grid.length;k+=13){p.grid[k]=2;p._paintOwnershipOrder[k]=1;}
   // A quality change re-packs the atlas: same face objects, another density.
   if(stress&&tick===150)for(const f of fs)f.atlas={ppm:f.atlas.ppm*1.6};
   assert.equal(subject.claimAncillaryCells(b,gb,tn,dT,contract),comparison.claimAncillaryCells(a,ga,tn,dT,contract),'claimed '+R+'@'+tick);
   same(a,b,R+'@'+tick);calls++;
  }
  replayable+=(gb._s3AncillaryCells||[]).flat().filter(c=>c?.cells).length;
  // A pooled record reused with other values must not replay the old cells.
  ga.entries=entries(fs.slice(3),R,seed+.13);gb.entries=ga.entries.slice();ga.team=gb.team=1;ga.paintOrder=gb.paintOrder=stress?0:3;
  for(const age of [.2,.5,.9,1.4,2.5,3.4]){ga.age=gb.age=age;const tn=Math.min(3,age/ga.dur),dT=1-Math.pow(1-Math.min(1,age/ga.dripDur),2.2);
   assert.equal(subject.claimAncillaryCells(b,gb,tn,dT,contract),comparison.claimAncillaryCells(a,ga,tn,dT,contract));same(a,b,'reuse '+R+'@'+age);}
 }
 return {calls,replayable};
}
test('native drip ticks replay settled pieces with the original claims, counts and order',()=>{
 assert.equal(run(true).calls,800);
});
test('legacy levels keep the full per-cell loop and identical claims',()=>{
 assert.deepEqual(run(false),{calls:800,replayable:0});
});
test('direct live ownership changes do not diverge from a full cell walk',()=>{
 const r=run(true,true);assert.equal(r.calls,800);assert.ok(r.replayable>100,'settled cache entries: '+r.replayable);
 assert.deepEqual(run(false,true),{calls:800,replayable:0});
});
test('replay is limited to settled wall pieces of native drip growth',()=>{
 assert.match(current,/!paint\.level\?\.native \|\| tn < 1\.45 \|\| !face\.wall \|\| !g\.dripDur \|\| piece\.type === 3/);
 assert.doesNotMatch(current,/join\('\/'\)/,'mask cache no longer formats a String key per entry');
});

test('local Splashdown matches the full native walk through growth, forced completion and wall drips', async () => {
  const full = await load(current.replace('const localSlam = isNative && isLocalSlam(g);', 'const localSlam = false;')
    .replace('if (isLocalSlam(g)) return null;', '') + exports);
  for (const hz of [30, 60, 120]) {
    const a = paint(full), b = paint(subject), charts = faces().slice(0, 6);
    const entries = [], R = 3.74;
    for (const [i, face] of charts.entries()) {
      face.atlas.ppm = [2, 3.27, 4, 8, 12, 5][i];
      const dn = i % 2 ? .12 : 1.25;
      entries.push(face, 5.125, 7.875, dn, 0, 0, 0, Math.sqrt(R * R - dn * dn));
    }
    const make = () => ({entries, R, entryStride: 8, team: 0, paintOrder: 2,
      seed: .733, kind: 3, dur: .305, dripDur: 3.3, age: 0});
    const marks = [[], []];
    for (const [index, p] of [a,b].entries()) {
      p._paintOrderRecords.push(1, 2, 3);
      p._inkMark = (face, i, j) => marks[index].push(face.grid + j * face.nu + i);
      p._paintOwnershipOrder.fill(3, 0, CELLS);
      p.grid.fill(2, 0, CELLS);
      p.counts[1] = CELLS;
    }
    function step(ga, gb, phase, drip) {
      const label = hz + 'Hz ' + ga.age;
      assert.equal(subject.claimAncillaryCells(b,gb,phase,drip,contract),
        full.claimAncillaryCells(a,ga,phase,drip,contract),label);
      same(a,b,label);
      assert.deepEqual(marks[1], marks[0]);
      marks[0].length = marks[1].length = 0;
    }
    const ga = make(), gb = make();
    for (let i = 1; i <= Math.ceil(3.3 * hz); i++) {
      ga.age = gb.age = i / hz;
      if (i === 4) for (const p of [a,b]) {
        p.grid.fill(2, CELLS, CELLS * 2);
        p._paintOwnershipOrder.fill(3, CELLS, CELLS * 2);
      }
      if (i === hz) charts[2].atlas = {ppm: 16};
      step(ga,gb,Math.min(3,ga.age/ga.dur),1-Math.pow(1-Math.min(1,ga.age/ga.dripDur),2.2));
    }
    assert.ok(b.grid.includes(1));
    // An opposing shot can finish a fresh record before the body has settled.
    const first = make(), second = make();
    step(first,second,3,1);
    assert.ok(first._s3SettledAncillary?.length, 'control reached the cloning path');
    assert.equal(second._s3SettledAncillary, undefined);
    assert.equal(second._s3AncillaryCells, undefined);
  }
});
