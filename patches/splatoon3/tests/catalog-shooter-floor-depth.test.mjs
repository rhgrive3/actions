import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';
import { catalogShooterFloorDepth } from '../runtime/shooter-impact-paint.mjs';

// The native InkFlight angle/height model is the parity oracle, not a claim
// that these reconstructed curves have been verified against the Switch.
const clamp=x=>Math.max(0,Math.min(1,x));
const mix=(a,b,t)=>a+(b-a)*t;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
const records=MAIN_WEAPON_CATALOG.records.filter(r=>r.family==='shooter'&&!r.legacy&&r.parameters.PaintParam?.DepthScaleMax>0);

test('all 13 additional Shooter source rows select angle, phase and height',()=>{
  assert.equal(records.length,13);
  let count=0;
  for(const r of records)for(const angle of [0,5,10,20,35,60,90])for(const phase of [0,1,2])for(const height of [1.05,5,12]){
    const q=r.parameters.PaintParam;
    const hi=phase===0?q.DepthScaleMax:q.DepthScaleMaxBreakFree;
    const lo=phase===0?q.DepthScaleMin:mix(q.DepthScaleMin,q.DepthScaleMinBreakFree,clamp((height-1.5)/8.5));
    near(catalogShooterFloorDepth(q,angle,phase,height),mix(hi,lo,clamp((angle-10)/25)));
    count++;
  }
  assert.equal(count,819);
});
test('missing parameters do not invent source-backed geometry',()=>{
  const q=records[0].parameters.PaintParam;
  assert.equal(catalogShooterFloorDepth({},35,0,1),null);
  assert.equal(catalogShooterFloorDepth(q,NaN,0,1),null);
  assert.equal(catalogShooterFloorDepth(q,35,3,1),null);
  assert.equal(catalogShooterFloorDepth({...q,DegreeUseDepthScaleMax:40,DegreeUseDepthScaleMin:35},35,0,1),null);
});
test('actual catalogue impact kernel changes only Shooter floor depth',()=>{
  // Execute the production kernel, retaining the exact generic width/factor
  // logic; the synthetic vector isolates the selected contact angle.
  const source=fs.readFileSync(new URL('../runtime/main-weapon-catalog.mjs',import.meta.url),'utf8');
  const start=source.indexOf('  function impactPaint(p,');
  const end=source.indexOf('  function collisionRadius(c,what,frames',start);
  assert.ok(start>=0&&end>start);
  const kernel=new Function('catalogShooterFloorDepth',
    'const EPS=1e-9;const finite=(x,f)=>Number.isFinite(x)?x:f;const clamp=x=>Math.max(0,Math.min(1,x));const lerp=(a,b,t)=>a+(b-a)*t;'+source.slice(start,end)+';return impactPaint;')(catalogShooterFloorDepth);
  for(const r of records)for(const angle of [5,20,35,60])for(const phase of [0,1,2])for(const height of [1.05,5,12]){
    const q=r.parameters.PaintParam;
    const make=family=>({start:{x:0,y:1.05,z:0},pos:{x:0,y:0,z:12},
      vel:{length:()=>1,dot:()=>Math.sin(angle*Math.PI/180)},catalog:{r:{...r,family},
      descriptor:{b:r.parameters,radius:q.WidthHalfNear,depth:q.DepthScaleMax,key:'normal'},phase,peakY:height}});
    const wall=kernel(make('shooter'),{y:0},{y:0});
    const floor=kernel(make('shooter'),{y:1},{y:0});
    const other=kernel(make('dualies'),{y:1},{y:0});
    near(floor.depth,catalogShooterFloorDepth(q,angle,phase,height));
    near(wall.depth,q.DepthScaleMax);
    near(other.depth,q.DepthScaleMax);
    near(floor.width,wall.width);
    near(floor.width,other.width);
  }
});
