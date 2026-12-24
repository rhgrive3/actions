#!/usr/bin/env node
// Authenticated offline candidate inventory, not a live-stage geometry scan.
// Run --owner with reviewed same-owner cases, then store the output next to
// their visual regression evidence. Without --owner this only reports counts.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { prepareNativeZFightingPlan } from '../../runtime/native-zfighting.mjs';
import { overlayTopologyOwner, remapInkOverlayTriangle, topologySurface } from './ink-overlay-topology.mjs';

const MAX_SOURCE_TRIS = 512, MAX_DRAW_TRIS = 512, MAX_ROWS_PER_OWNER = 64;
const MAX_ROWS_PER_STAGE = 96, MAX_EMITTED_PER_STAGE = 384;
const [dir, ...args] = process.argv.slice(2);
if (!dir || args.length%2 || args.some((v,i)=>i%2===0&&v!=='--owner'))
  throw Error('usage: node bake-ink-overlay-topology.mjs <stage-pack-dir> [--owner <exact source object name> ...]');
const ownerNames = new Set(args.filter((_,i)=>i%2===1));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = fs.readFileSync(path.join(dir,'stage.json'));
const record = JSON.parse(raw), {manifest:m}=record;
if (record.schema!==2 || !m?.geometry?.bakedDedup || record.id!==m.id)
  throw Error('expected native schema 2 with final baked display indices');
function array(key, Type){
  const h=record.arrays?.[key];
  if (!h || h.type!==Type.name) throw Error('unexpected stage array '+key);
  const chunks=h.chunks.map(c=>{
    const file=path.join(dir,path.basename(c.file)),b=fs.readFileSync(file);
    if (b.length!==c.bytes || sha(b)!==c.sha256) throw Error('bad stage chunk '+file);
    return b;
  });
  const b=Buffer.concat(chunks);
  if (b.length!==h.length*Type.BYTES_PER_ELEMENT) throw Error('wrong array length '+key);
  return new Type(Uint8Array.from(b).buffer);
}
const vertices=array('vertices',Float32Array),indices=array('indices',Uint32Array),
  triangles=array('triangles',Float32Array),objectIds=array('objectIds',Uint32Array),
  triangleFace=array('triangleFace',Int32Array);
const scanStart=performance.now(), plan=prepareNativeZFightingPlan(m,vertices,indices);
const audited=[], sources=new Map();
for(let owner=0;owner<m.objects.length;owner++){
  const o=m.objects[owner];
  if(ownerNames.size&&!ownerNames.has(o.name))continue;
  if(!overlayTopologyOwner(o,m.materials[o.material])||o.ic/3>MAX_DRAW_TRIS||
    plan.overrideByObject.has(o.name)||plan.biasByObject.has(o.name)||plan.hiddenObjects.has(o.name))continue;
  sources.set(owner,[]);
}
for(let t=0;t<objectIds.length;t++){
  const list=sources.get(objectIds[t]);
  if(list&&list.length<=MAX_SOURCE_TRIS)list.push(t);
}
for(const [owner,sourceIds] of sources){
  if(sourceIds.length>MAX_SOURCE_TRIS)continue;
  const o=m.objects[owner],draw=[], eligible=[];
  for(let t=0;t<o.ic/3;t++){
    const points=[0,1,2].map(k=>{
      const at=(o.vo+indices[o.io+t*3+k])*8;
      return Array.from(vertices.subarray(at,at+3));
    });
    draw.push(points.flat());
    const surf=topologySurface(t,owner,points);
    if(surf)eligible.push(surf);
  }
  const rows=[], used=new Set();let tested=0;
  for(const t of sourceIds){
    const face=triangleFace[t];
    if(face<0)continue;
    const pts=[0,1,2].map(k=>Array.from(triangles.subarray(t*9+k*3,t*9+k*3+3)));
    const source=topologySurface(t,owner,pts);
    if(!source)continue;
    tested++;
    const mapped=remapInkOverlayTriangle(source,eligible);
    if(!mapped)continue;
    for(const part of mapped.parts)if(part.mapped)used.add(part.surface);
    rows.push([t,face,pts.flat(),mapped.parts.map(p=>p.logical.flatMap((v,k)=>[...v,p.raster[k][1]]))]);
  }
  if(rows.length>MAX_ROWS_PER_OWNER)continue;
  const display=Array.from(used).sort((a,b)=>a-b).map(t=>[t,draw[t]]);
  audited.push({owner,name:o.name,display,rows,tested,candidates:eligible.length,sourceTris:sourceIds.length,drawTris:draw.length});
}
const picked=audited.filter(o=>o.rows.length);
const rows=picked.reduce((n,o)=>n+o.rows.length,0), emitted=picked.reduce((n,o)=>n+o.rows.reduce((n,r)=>n+r[3].length,0),0);
console.error(JSON.stringify({stage:m.id,objects:m.objects.length,eligibleOwners:audited.length,mappedOwners:picked.length,rows,emitted,
  surfaces:audited.filter(o=>o.rows.length||ownerNames.has(o.name)).map(o=>({owner:o.owner,name:o.name,tested:o.tested,display:o.candidates,rows:o.rows.length})),
  offlineMilliseconds:performance.now()-scanStart}));
if(!ownerNames.size)process.exit(0);
if(audited.length!==ownerNames.size || picked.length!==ownerNames.size || rows>MAX_ROWS_PER_STAGE || emitted>MAX_EMITTED_PER_STAGE)
  throw Error('requested bake must have reviewed, bounded, nonempty correspondence for each named owner');
console.log(JSON.stringify({stageSha:sha(raw),owners:picked.map(({owner,name,display,rows})=>({owner,name,display,rows}))}));
