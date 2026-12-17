// Diagnostic only. Uses production composition, real projectiles/CPU paint,
// a controlled (not retail-measured) muzzle and preserved firing ordinals.
// This does not set an area-to-point calibration or change gameplay.
import {TURF_POINTS_PER_AREA} from '../patches/splatoon3/runtime/special-paint-rate.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fixture,emitMainShot} from '../patches/splatoon3/tests/source-fixture.mjs';
import {makePaintWorld} from '../patches/splatoon3/tests/paint-authority-fixture.mjs';

const f=await fixture({fullRuntime:true,productionComposition:true,realProjectiles:true});
// Preserve the original defaults; 4 seeds x 25 shots gives 100 shots per condition.
const seedCount=Number(process.env.INKWAVE_PAINT_SEEDS??3);
const shotsPerActor=Number(process.env.INKWAVE_PAINT_SHOTS_PER_SEED??15);
assert.ok(Number.isSafeInteger(seedCount)&&seedCount>0&&Number.isSafeInteger(shotsPerActor)&&shotsPerActor>0);
const seeds=Array.from({length:seedCount},(_,i)=>i+1);
const ids=(process.env.INKWAVE_PAINT_IDS??'shooter,charger,s3-charger-long,s3-shooter-first,s3-shooter-precision').split(',').filter(Boolean);
const records=[];
let observedActor=null,fires=0;
f.on('weapon:fire',event=>{if(event.actor===observedActor)fires++;});
for(const id of ids){
 for(const full of (id.includes('charger')?[false,true]:[false])){
  for(const seed of seeds){
   let rng=seed,a;
   f.setRandom(()=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)/4294967296));
   // Retain the actor and runner across shots: resetting each one
   // would sample only the first SplitNum/nearest-splash phase.
   for(let ordinal=0;ordinal<shotsPerActor;ordinal++){
    f.G.projectiles?.clear();
    const time=f.G.time;
    const {paint,face}=makePaintWorld(f);f.G.settings={};f.G.time=time;
    a??=f.make(id);f.G.actors=[a];a.form='kid';a.pos.set(0,0,0);
    a.character.root.position.copy(a.pos);
    a.aimDir.set(0,0,1);a.aimPoint.set(0,1.05,100);a.ink=100;
    const prior=a.stats.turf;
    a.special=0;
    const splats=[],nativeSplat=paint.splat;
    paint.splat=function(at,radius,team,options={}){
      const event={kind:options.kind??'unspecified',x:at.x,y:at.y,z:at.z,radius,stretch:options.stretchAmt??0,team};
      const credited=nativeSplat.call(this,at,radius,team,options);
      if(Number.isFinite(credited))splats.push({...event,immediateArea:credited});
      return credited;
    };
    observedActor=a;fires=0;
    if(!id.includes('charger'))emitMainShot(f,a);
    else {
     const frames=full?(a.weapon.catalogRecord?.parameters.WeaponParam.ChargeFrameFullCharge??60)+2:(id==='charger'?9:1);
     a.intent.fire=true;f.tick(a,frames);
    }
    a.intent.fire=false;f.tick(a,45);
    // Native Charger is a flight job, not an entry in projectiles.list.
    assert.equal(fires,1,id+' must accept exactly one shot');
    for(let i=0;i<240;i++){
     f.G.time+=1/60;f.G.projectiles.update(1/60);paint.advanceSimulation(1/60);
    }
    const area=paint.counts[0]*face.cu*face.cv,turfGain=a.stats.turf-prior;
    assert.ok(area>0,id+' must reach the flat floor');
    assert.ok(Math.abs(turfGain-area)<1e-7,id+' must credit owned area exactly once');
    const immediateArea=splats.reduce((n,x)=>n+x.immediateArea,0);
    records.push({id,full,seed,ordinal,acceptedShots:fires,area,turfGain,gaugeGain:a.special,
      gaugeCap:a.specialCost(),splats,immediateArea,otherOrDelayedArea:turfGain-immediateArea});
   }
  }
 }
}
const groups=[];
for(const id of [...new Set(records.map(r=>r.id))])for(const full of [false,true]){
 const rows=records.filter(r=>r.id===id&&r.full===full);if(!rows.length)continue;
 const meanArea=rows.reduce((sum,r)=>sum+r.area,0)/rows.length;
 const mean=key=>rows.reduce((n,r)=>n+r[key],0)/rows.length;
 const immediateByKind={};
 for(const row of rows)for(const event of row.splats){
   const bucket=immediateByKind[event.kind]??={meanCount:0,meanImmediateArea:0};
   bucket.meanCount+=1/rows.length;bucket.meanImmediateArea+=event.immediateArea/rows.length;
 }
 groups.push({id,full,samples:rows.length,meanArea,minArea:Math.min(...rows.map(r=>r.area)),maxArea:Math.max(...rows.map(r=>r.area)),
   meanPoints:meanArea*TURF_POINTS_PER_AREA,meanGaugeGain:mean('gaugeGain'),meanImmediateArea:mean('immediateArea'),
   meanOtherOrDelayedArea:mean('otherOrDelayedArea'),immediateByKind});
}
const result={sourceHead:process.env.INKWAVE_MEASURE_SOURCE_SHA??null,
 conditions:{productionComposition:true,realProjectiles:true,cpuPaint:true,actualRenderedCharacter:false,
  controlledMuzzle:[0,1.05,.3],horizontalAim:true,flatUnpaintedFloor:true,cell:.25,seeds,
  shotsPerActor,preserveShotOrdinals:true,acceptedShotsPerSample:1,simulationHz:60,
  projectileAndPaintDrainFrames:240,retailMatchedConditions:false},groups,records};
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({sourceHead:result.sourceHead,conditions:result.conditions,groups},null,2));
