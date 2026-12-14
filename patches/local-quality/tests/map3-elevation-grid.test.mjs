import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMap3Spacing,map3SampleGrid,map3HumanoidTerrainRadius,map3TerrainTags} from '../../../scripts/lib/map3-elevation-grid.mjs';
test('elevation spacing rejects nonpositive/nonfinite and excessive sample counts',()=>{
 assert.equal(parseMap3Spacing(undefined),.1);
 for(const v of ['0','-1','NaN','Infinity',''])assert.throws(()=>parseMap3Spacing(v),/finite and positive/);
 const bounds={minX:-2,maxX:3,minZ:4,maxZ:7};
 assert.throws(()=>map3SampleGrid(bounds,Number.MIN_VALUE),/exceeds/);
 assert.throws(()=>map3SampleGrid({...bounds,maxX:-2},1),/bounds/);
});
test('elevation grid covers nondivisible bounds with true cell areas',()=>{
 const g=map3SampleGrid({minX:-2,maxX:3,minZ:4,maxZ:7},2);
 assert.equal(g.countX,3);assert.equal(g.countZ,2);
 assert.ok(Math.abs(g.cellArea*g.countX*g.countZ-15)<1e-12);
 assert.ok(-2+(g.countX-.5)*g.dx<3);assert.ok(4+(g.countZ-.5)*g.dz<7);
});

test('projected terrain includes explicitly walkable island ramps and excludes cover',()=>{
 const tags=map3TerrainTags({floors:[{id:'deck'}],ramps:[{id:'approach'}],obstacles:[
 {id:'A_island_ramp',walkable:true},{id:'B_island_ramp',walkable:true},{id:'cover'},{id:'wall',walkable:false}]});
 assert.deepEqual([...tags],['deck','approach','A_island_ramp','B_island_ramp']);
});
test('terrain clearance uses the scaled humanoid radius rather than generic actor radius',()=>{
 assert.equal(map3HumanoidTerrainRadius({radius:.38,s3HumanoidTerrainRadiusRaw:.35,s3TerrainDistanceScale:1}),.35);
 assert.equal(map3HumanoidTerrainRadius({radius:.38,s3HumanoidTerrainRadiusRaw:.35,s3TerrainDistanceScale:2}),.7);
 assert.throws(()=>map3HumanoidTerrainRadius({radius:.38}),/missing humanoid terrain radius/);
});
