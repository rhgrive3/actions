// Sample projected walkable terrain in the production-composed Level.
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import { parseMap3Spacing, map3SampleGrid, map3HumanoidTerrainRadius, map3TerrainTags } from './lib/map3-elevation-grid.mjs';
const source=path.resolve(process.argv[2] || process.cwd()),spacing=parseMap3Spacing(process.argv[3]);
const {fixture}=await import(pathToFileURL(source+'/patches/splatoon3/tests/source-fixture.mjs'));
// The built fixture reports provenance via console.log; route that diagnostic to stderr.
let f;
const originalLog=console.log;
try {
 console.log=(...args)=>console.error(...args);
 f=await fixture({productionComposition:true,fullRuntime:true,extraExports:`
 export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
 export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
 export { NavGraph } from './inkwave-public/src/game/nav.js';
`});
} finally { console.log=originalLog; }
const {MAP_LAYOUTS,map3ArtColliders,Level,Physics,NavGraph,THREE,WALKABLE,PLAYER}=f;
const terrainRadius=map3HumanoidTerrainRadius(PLAYER);
const edge=[-.5,.6,1.8,3,4.2,5.4,6.6],labels=['<−0.5','−0.5–<0.6','0.6–<1.8','1.8–<3.0','3.0–<4.2','4.2–<5.4','5.4–<6.6','≥6.6'];
function bin(y){return edge.findIndex(a=>y<a)===-1?edge.length:edge.findIndex(a=>y<a);}
function acc(){return {n:0,slope:0,yMin:Infinity,yMax:-Infinity,slopeMin:Infinity,slopeMax:-Infinity,gradeMax:0,bins:labels.map(()=>[0,0]),flats:{},means:[0,0],stacks:0,xz:0}}
function insert(a,c){a.n++;a.slope+=c.sloped;a.yMin=Math.min(a.yMin,c.y);a.yMax=Math.max(a.yMax,c.y);a.bins[bin(c.y)][c.sloped]++;
 if (c.sloped) {a.gradeMax=Math.max(a.gradeMax,c.grade);a.slopeMin=Math.min(a.slopeMin,c.y);a.slopeMax=Math.max(a.slopeMax,c.y);}
 else {const k=c.y.toFixed(2);a.flats[k]=(a.flats[k]??0)+1;}
 a.means[0]+=c.y;a.means[1]+=c.y*c.y;
}
const r=n=>Number.isFinite(n)?+n.toFixed(4):null;
function report(a,cellArea){
 const area=c=>r(c*cellArea),pc=c=>r(c/a.n*100);
 return {projectedWU2:area(a.n),yRange:[r(a.yMin),r(a.yMax)],flatWU2:area(a.n-a.slope),slopeWU2:area(a.slope),slopeYRange:[r(a.slopeMin),r(a.slopeMax)],maxPercentGrade:r(a.gradeMax),meanY:r(a.means[0]/a.n),sdY:r(Math.sqrt(a.means[1]/a.n-(a.means[0]/a.n)**2)),
 footprintWU2:area(a.xz),stackedFootprintWU2:area(a.stacks),
 bins:labels.map((label,i)=>({label,flatWU2:area(a.bins[i][0]),slopeWU2:area(a.bins[i][1]),percent:pc(a.bins[i][0]+a.bins[i][1])})),
 horizontalYLevels:Object.fromEntries(Object.entries(a.flats).sort((a,b)=>+a[0]-+b[0]).map(([k,v])=>[k,area(v)]))};
}
const results={source,builtSite:process.env.INKWAVE_BUILT_SITE||null,spacing, actor:{height:PLAYER.height,stepUp:PLAYER.stepUp,radius:terrainRadius,WALKABLE}, stages:{}};
for(const id of ['tidewater','kelpline']){
 const layout=MAP_LAYOUTS[id],level=new Level(layout,map3ArtColliders(layout)),physics=new Physics(level),nav=new NavGraph(level,physics);
 const terrainTags=map3TerrainTags(layout.map3Playable);
 const {minX,maxX,minZ,maxZ}=level.bounds,ids=[],candidates=[],v=new THREE.Vector3();
 const a=acc(),main=acc(),center=acc(),top=acc();
 const {countX,countZ,dx,dz,cellArea}=map3SampleGrid({minX,maxX,minZ,maxZ},spacing);
 for(let ix=0;ix<countX;ix++)for(let iz=0;iz<countZ;iz++){
  const x=minX+(ix+.5)*dx,z=minZ+(iz+.5)*dz;
  candidates.length=0;
  level.queryBlocks(x-.01,z-.01,x+.01,z+.01,ids);
  for(const j of ids){
   const b=level.blocks[j],n=b.axes[1];
   if(!b.solid||b.roof||b.rail||b.noNav||n.y<WALKABLE)continue;
   // Native beam/support plane, not a render mesh or highest-only query.
   const tx=b.center.x+n.x*b.half.y,ty=b.center.y+n.y*b.half.y,tz=b.center.z+n.z*b.half.y;
   const y=ty-(n.x*(x-tx)+n.z*(z-tz))/n.y;
   if(y<=layout.waterY||!level.pointInBlock(b,v.set(x,y-.004,z),.00005))continue;
   v.set(x,y+.004,z);
   if(ids.some(k=>k!==j&&level.blocks[k].solid&&level.pointInBlock(level.blocks[k],v,0)))continue;
   if(!physics.bodyFits(v.set(x,y,z),terrainRadius,PLAYER.stepUp,PLAYER.height))continue;
   candidates.push({y,sloped:n.y<.99999?1:0,grade:Math.hypot(n.x,n.z)/n.y*100,terrain:terrainTags.has(b.tag)});
  }
  // Coplanar seams and tessellated islands are counted once per x/z/y.
  // Different floors in the same XZ sample remain independent.
  candidates.sort((a,b)=>b.y-a.y||b.terrain-a.terrain||a.sloped-b.sloped);
  let keep=0;
  for(const c of candidates){
   if(keep&&Math.abs(c.y-candidates[keep-1].y)<.025){
    if(c.terrain&&!candidates[keep-1].terrain)candidates[keep-1]=c;
    continue;
   }
   candidates[keep++]=c;
  }
  if(!keep)continue;
  a.xz++;a.stacks+=keep>1;top.xz++;insert(top,candidates[0]);
  const inCenter=Math.abs(z)<24, m=+candidates.slice(0,keep).filter(c=>c.terrain).length;
  main.xz+=m>0;main.stacks+=m>1;center.xz+=inCenter&&m>0;center.stacks+=inCenter&&m>1;
  for(let j=0;j<keep;j++){const c=candidates[j];insert(a,c);if(c.terrain){insert(main,c);if(inCenter)insert(center,c);}}
 }
 const reverse=nav.nodes.map(()=>[]);
 for(const n of nav.nodes)for(const e of n.nb)reverse[e.to].push({to:n.id,type:e.type});
 function walk(start,adj,team,onlyWalk=false){
  const seen=new Uint8Array(nav.nodes.length), todo=[start];seen[start]=1;
  for(let i=0;i<todo.length;i++)for(const e of adj(todo[i])){
   const n=nav.nodes[e.to];if(!nav.valid[e.to]||seen[e.to]||n.zone>=0&&n.zone!==team||onlyWalk&&e.type!=='walk')continue;
   seen[e.to]=1;todo.push(e.to);
  }
  return seen;
 }
 const teamNav=level.spawnPads.map((p,team)=>{
  const start=nav.nearest(p),fwd=walk(start,n=>nav.nodes[n].nb,team),back=walk(start,n=>reverse[n],team),onFoot=walk(start,n=>nav.nodes[n].nb,team,true);
  return labels.map((label,i)=>{const ns=nav.validIds.filter(n=>bin(nav.nodes[n].y)===i);return{label,retained:ns.length,reachable:ns.filter(n=>fwd[n]).length,alsoReturn:ns.filter(n=>fwd[n]&&back[n]).length,walkEdgesOnly:ns.filter(n=>onFoot[n]).length};});
 });
 level.layoutLightmap();
 results.stages[id]={layoutHash:level.layoutHash,levelBlocks:level.blocks.length,faces:level.faces.length,samplingGrid:{countX,countZ,dx,dz,cellArea},allWalkable:report(a,cellArea),terrain:report(main,cellArea),centralTerrain:report(center,cellArea),highestOnly:report(top,cellArea),nav:{nodes:nav.nodes.length,retained:nav.validIds.length,teamNav}};
}
process.stdout.write(JSON.stringify(results,null,2)+'\n');
