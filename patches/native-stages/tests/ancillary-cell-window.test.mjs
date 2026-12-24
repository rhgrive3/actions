import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {adaptNativeStages} from '../adapter.mjs';
import * as helpers from '../runtime/native-paint.mjs';

// Pieces that cannot reach a chart's cells are dropped before they are built.
// The same source with an endless window builds every piece: ownership, area
// and version must be identical, for the raw and the native-adapted module.
const file='patches/splatoon3/runtime/paint-ownership.mjs';
const raw=fs.readFileSync(new URL('../../splatoon3/runtime/paint-ownership.mjs',import.meta.url),'utf8');
const box='_cellWindow[0] = a0 - px; _cellWindow[1] = a1 + px; _cellWindow[2] = b0 - py; _cellWindow[3] = b1 + py;';
assert.equal(raw.split(box).length,2);
const endless=raw.replace(box,'_cellWindow[0] = _cellWindow[2] = -Infinity; _cellWindow[1] = _cellWindow[3] = Infinity;');
const load=(code,native)=>{
  if(native)code=adaptNativeStages(file,code).replace(/import .*native-paint.*;\n/,Object.values(helpers).filter(f=>typeof f==='function').map(f=>f.toString()).join('\n')+'\n');
  assert.equal(code.split('function allocPiece(idx) {').length,2);
  code=code.replace('function allocPiece(idx) {','let built=0;export const piecesBuilt=()=>built;\nfunction allocPiece(idx) { built++;')
    .replace(/from '(\.\/[^']+)'/g,(_,rel)=>'from '+JSON.stringify(new URL('../../splatoon3/runtime/'+rel,import.meta.url).href));
  return import('data:text/javascript;base64,'+Buffer.from(code+'\nexport {claimAncillaryCells,ensureOwnershipState};').toString('base64'));
};
const contract={kind:{speck:7},shapes:[[5,2,2,3],[3,4,3,2],[7,3,6,4],[10,5,8,5],[3,2,2,2],[2,1,1,1],[0,0,0,0],[0,0,0,0]],reach:[2.8,3,2.8,2.8,3,2.8,1,1],dripReach:3.9};
const random=seed=>()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;

function world(mod,native,seed){
  const R=random(seed),faces=[];let cells=0;
  for(let i=0;i<60;i++){
    const nu=1+Math.floor(R()*(i%6?6:40)),nv=1+Math.floor(R()*(i%6?6:40)),cu=.08+R()*.3,cv=.08+R()*.3;
    faces.push({atlas:{ppm:[4,12,40][i%3],pad:2},su:nu*cu,sv:nv*cv,nu,nv,cu,cv,grid:cells,wall:i%3===1,turf:i%3!==1});cells+=nu*nv;
  }
  const paint={level:{native},grid:new Uint8Array(cells),dead:new Uint8Array(cells),counts:[0,0],version:0};
  mod.ensureOwnershipState(paint);
  for(let i=0;i<cells;i++)if(R()<.05)paint.dead[i]=1;
  const stamps=[];
  for(let id=1;id<=6;id++){
    paint._paintOrderRecords.push(id);
    const entries=[],radius=1+R()*2.7;
    for(const f of faces){
      const a=R()*Math.PI*2,sa=id%2?R()*.9:0;
      entries.push(f,(R()*3-1)*f.su+(R()-.5)*radius,(R()*3-1)*f.sv+(R()-.5)*radius,R()*radius,sa?Math.cos(a):0,sa?Math.sin(a):0,sa);
    }
    stamps.push({R:radius,kind:[3,2,1,0,3,4][id-1],seed:R(),team:id%2,paintOrder:id,entries,dripDur:3.3,dur:.27,age:0,...(id===5?{netOrderId:'n'}:{})});
  }
  return{paint,stamps};
}

for(const native of [false,true])test(`dropping out-of-reach pieces never changes ownership (${native?'native':'local'} stages)`,async()=>{
  const all=await load(endless,native),near=await load(raw,native);
  let claimed=0;
  for(const seed of [3,17,2026,90001])for(const hz of [30,60]){
    const a=world(all,native,seed),b=world(near,native,seed);
    for(let tick=0;tick<hz*.6;tick++)for(let k=0;k<a.stamps.length;k++){
      const age=tick/hz-k*.03;if(age<0)continue;
      const tn=Math.min(3,age/.27),dT=1-Math.pow(1-Math.min(1,age/3.3),2.2);
      a.stamps[k].age=b.stamps[k].age=age;
      const value=all.claimAncillaryCells(a.paint,a.stamps[k],tn,dT,contract);
      assert.equal(near.claimAncillaryCells(b.paint,b.stamps[k],tn,dT,contract),value);claimed+=value;
    }
    assert.deepEqual(b.paint.grid,a.paint.grid);assert.deepEqual(b.paint._paintOwnershipOrder,a.paint._paintOwnershipOrder);
    assert.deepEqual(b.paint.counts,a.paint.counts);assert.equal(b.paint.version,a.paint.version);
  }
  assert.ok(claimed>0);
  assert.ok(near.piecesBuilt()<all.piecesBuilt()*.7,`${near.piecesBuilt()} of ${all.piecesBuilt()} pieces built`);
});
