import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import v8 from 'node:v8';
import {adaptNativeStages} from '../adapter.mjs';
import * as helpers from '../runtime/native-paint.mjs';
import {fixture} from '../../splatoon3/tests/source-fixture.mjs';

const raw=fs.readFileSync(new URL('../../splatoon3/runtime/paint-ownership.mjs',import.meta.url),'utf8');
const level=fs.readFileSync(new URL('../runtime/native-level.mjs',import.meta.url),'utf8');
const layoutNativePaint=new Function(level.slice(level.indexOf('export function layoutNativePaint')).replace('export ','')+'\nreturn layoutNativePaint;')();
const window_='if (raysOnly && sa === 0 && !(g.netOrderId && face.wall)) {';
assert.equal(raw.split(window_).length,2,'one explicit ray window');
const direct='(tn < 1.45 || raysOnly)';
const load=(code,plain)=>{
  code=adaptNativeStages('patches/splatoon3/runtime/paint-ownership.mjs',code);
  assert.equal(code.split(direct).length,2,'one explicit settled ray pass');
  if(plain)code=code.replace(direct,'tn < 1.45');
  code=code.replace(/import .*native-paint.*;\n/,Object.values(helpers).filter(f=>typeof f==='function').map(f=>f.toString()).join('\n')+'\n')
    .replace(/from '(\.\/[^']+)'/g,(_,rel)=>'from '+JSON.stringify(new URL('../../splatoon3/runtime/'+rel,import.meta.url).href))
    .replace('dT, contract, cells = null) {','dT, contract, cells = null) { prepares++;');
  return import('data:text/javascript;base64,'+Buffer.from('let prepares=0;\n'+code+'\nexport {claimAncillaryCells,ensureOwnershipState};export const count=()=>prepares;').toString('base64'));
};
// The same module with both shortcuts off is the reference.
const before=await load(raw.replace(window_,'if (false) {'),true),after=await load(raw,false);
const shapes=[[5,0,0,3],[3,0,0,2],[7,0,0,4],[10,0,0,5],[3,0,0,2],[2,0,0,1],[0,0,0,0],[4,2,3,2]];
const contract={kind:{speck:7},shapes,reach:[2.8,3,2.8,2.8,3,2.8,1,1],dripReach:3.9};
const random=seed=>()=>{let t=seed=(seed+0x6D2B79F5)|0;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};

test('ray window and direct settling claim the same cells, order, area and version as the full pass',()=>{
  let claimed=0;const start=[before.count(),after.count()];
  for(let world=0;world<60;world++){
    const roll=random(world+1),native=world%5!==4,faces=[];let cells=0;
    for(let i=0;i<14;i++){
      const nu=1+Math.floor(roll()**2*24),nv=1+Math.floor(roll()**2*24),cu=.15+roll()*.2,cv=.15+roll()*.2;
      faces.push({atlas:{ppm:[1.3,2,4,6.5,30][Math.floor(roll()*5)],pad:2},su:nu*cu,sv:nv*cv,nu,nv,cu,cv,grid:cells,wall:roll()<.4,turf:roll()<.6});cells+=nu*nv;
    }
    const make=mod=>{const p={level:{native},grid:new Uint8Array(cells),dead:new Uint8Array(cells),counts:[0,0],version:0};mod.ensureOwnershipState(p);for(let i=1;i<40;i++)p._paintOrderRecords[i]=i;return p;};
    const a=make(before),b=make(after);
    for(let i=0;i<cells;i++)a.dead[i]=b.dead[i]=roll()<.3?1:0;
    for(let order=1;order<14;order++){
      const R=roll()<.2?3.74:.2+roll()*3.2,entries=[];
      for(const f of faces){
        const angle=roll()*6.3,sa=roll()<.3?roll()*1.3:0;
        entries.push(f,(roll()*2-.5)*f.su,(roll()*2-.5)*f.sv,(roll()-.2)*R,sa?Math.cos(angle):0,sa?Math.sin(angle):0,sa,0);
      }
      const net=roll()<.25?order:0,g=()=>({R,kind:Math.floor(roll2()*7),seed:roll2(),team:order%2,paintOrder:order,netOrderId:net,entries,entryStride:8,dripDur:roll2()<.5?2:0,dur:.2,age:0});
      const s=Math.floor(roll()*1e9);let roll2=random(s);const ga=g();roll2=random(s);const gb=g();
      const steps=roll()<.3?[3]:[.05,.3,.6,.9,1.02,1.3,1.5,2,3];
      for(const tn of steps){
        ga.age=gb.age=tn*.2;const dT=Math.min(1,tn/3);
        const area=before.claimAncillaryCells(a,ga,tn,dT,contract);claimed+=area;
        assert.ok(Object.is(after.claimAncillaryCells(b,gb,tn,dT,contract),area),`world ${world} order ${order} tn ${tn}`);
        assert.deepEqual(b.grid,a.grid);assert.deepEqual(b._paintOwnershipOrder,a._paintOwnershipOrder);
        assert.deepEqual(b.counts,a.counts);assert.equal(b.version,a.version);
      }
    }
  }
  assert.ok(claimed>10,'the worlds do claim ancillary cells');
  assert.ok(after.count()-start[1]<(before.count()-start[0])*.95,'far charts are dropped before their masks are built');
});

test('chart records and pooled growth records keep fast properties V8 can optimise',async()=>{
  v8.setFlagsFromString('--allow-natives-syntax');
  const fast=new Function('o','return %HasFastProperties(o)'),sameMap=new Function('a','b','return %HaveSameMap(a,b)');
  const {PaintSystem}=await fixture({productionComposition:true});
  const p=Object.create(PaintSystem.prototype);
  Object.assign(p,{_splatGrowthPool:[],_splatEntryPool:[],_splatPoolsDisposed:false,_splatPoolStats:{growthRecordsReused:0,growthRecordsCreated:0,entryArraysReused:0,entryArraysCreated:0},_growthTeams:[0,0],_growthTrackedCount:0,_growthUnknownCount:0});
  const g=p._takeSplatGrowth();g.entries=[];g.kind=0;
  p._retainSplatGrowth(g);g._later=1;p._releaseSplatGrowth(g);
  assert.equal(p._growthTrackedCount,0);assert.deepEqual(p._growthTeams,[0,0]);assert.equal(fast(g),true);
  p._releaseSplatGrowth(g);assert.equal(p._growthTrackedCount,0,'a second release is not counted again');

  const face=(turf,su)=>({paintable:true,turf,su,sv:1,area:su});
  const layout=()=>{const paint={size:256,level:{faces:[face(true,1),face(true,3.3),face(true,2)]}};layoutNativePaint(paint,8);return paint.paintFaces.map(f=>f.atlas);};
  const atlases=layout();
  // Any other {x, y, ...} literal with fractions used to deprecate these.
  for(let i=0;i<4;i++)Object.is({x:.5,y:.5,w:.5,h:.5,ppm:.5,pad:.5},i);
  for(const a of [...atlases,...layout()])assert.ok(sameMap(a,atlases[0]));
  assert.deepEqual(Object.keys(atlases[0]).sort(),['h','pad','ppm','w','x','y']);
});
