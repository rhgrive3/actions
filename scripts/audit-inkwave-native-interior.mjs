// Offline static display analysis. Run after regenerating native face layers.
import { FACE_LAYERS } from '../patches/native-stages/runtime/native-face-layers.mjs';
import { encodeLayers } from './lib/inkwave-face-layers.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { auditChunk } from './lib/inkwave-native-audit-chunk.mjs';
import { prepareNativeZFightingPlan } from '../patches/native-stages/runtime/native-zfighting.mjs';
import { nativeInteriorFace, nativeInterior } from './lib/inkwave-native-interior.mjs';
const render=readFileSync('patches/native-stages/runtime/native-render.mjs','utf8');
const ghost=Function(render.slice(render.indexOf('const NATIVE_GHOST_PROXY_RE'),render.indexOf('export function nativeDisplay('))
  .replace('export function isNative','function isNative')+'return isNativeGhostVisual;')();
const stages=process.argv.slice(2).filter(s=>!s.startsWith('--'));
if(process.argv.includes('--write')&&stages.length)throw Error('Regenerate all stages together');
if(!stages.length)stages.push(...readdirSync('native-prebuilt').filter(x=>x!=='packs'&&/^[a-z]+$/.test(x)).sort());
const write=process.argv.includes('--write');
const result={};
for(const id of stages){
  const {manifest:m,arrays}=JSON.parse(readFileSync('native-prebuilt/'+id+'/stage.json'));
  const get=(name,ctor)=>{
    const b=Buffer.concat(arrays[name].chunks.map(c=>auditChunk(id,c)));
    return new ctor(b.buffer,b.byteOffset,b.byteLength/4);
  };
  const vertices=get('vertices',Float32Array),indices=get('indices',Uint32Array);
  const ghosts=new Set(m.objects.filter(o=>o.active&&ghost(o,m.materials[o.material])).map(o=>o.name));
  const plan=prepareNativeZFightingPlan(m,vertices,indices,null,{skipBackToBack:ghosts,skipOccluders:ghosts});
  const faces=[],elided=[];
  let n=0;
  for(const [owner,o] of m.objects.entries()){
    if(!o.active||ghosts.has(o.name)||plan.hiddenObjects.has(o.name))continue;
    const mat=m.materials[o.material],override=plan.overrideByObject.get(o.name);
    const v=override?.vb??vertices.subarray(o.vo*8),i=override?.ib??indices.subarray(o.io,o.io+o.ic);
    const ranks=new Map(plan.layers?.get(o)?.slice(2).map(c=>[c>>>8,c&255]));
    const solid=!!((o.collidable&&!o.grate||o.background)&&mat&&!mat.hasAlpha&&!mat.maps?.opacity&&!plan.biasByObject.has(o.name)&&!override);
    const candidate=!o.dynamic&&!o.animated&&!o.movable&&!o.glass&&!/_Water$/.test(o.material)&&!override&&!plan.biasByObject.has(o.name);
    for(let t=0;t<i.length/3;t++){
      if(ranks.get(t)===15)continue;
      n++;
      if(!candidate)continue;
      const p=[];
      for(let j=3*t;j<3*t+3;j++){const a=i[j]*8;p.push([v[a],v[a+1],v[a+2]]);}
      if(p[0].every((x,k)=>x===p[1][k])||p[1].every((x,k)=>x===p[2][k])||p[2].every((x,k)=>x===p[0][k])){
        if(!ranks.has(t))elided.push([owner,t]);continue;
      }
      const f=nativeInteriorFace(p,solid&&!ranks.has(t),!ranks.has(t));
      f.owner=owner;f.background=!!o.background;f.index=t;faces.push(f);
    }
  }
  // Native solid passes render both sides, including the shadow pass.
  // Keep non-casting scenery separate from collidable arena occluders.
  // The normal match camera has a 0.15 m near plane. Both passes require
  // strict 0.16 m separation, on top of external camera collision probes.
  const {stats,hidden}=nativeInterior(faces.filter(f=>!f.background));
  const bg=nativeInterior(faces.filter(f=>f.background));
  const groups=new Map();
  function add(owner,index,supports){
    if(m.objects[owner].collidable)assert.ok(supports.every(i=>m.objects[i].collidable &&
      m.objects[i].boundingSphere?.radius>=.025),'shadow caster requires a casting shell');
    const key=supports.join(',');
    if(!groups.has(key))groups.set(key,{supports,rows:new Map()});
    const {rows}=groups.get(key);
    if(!rows.has(owner))rows.set(owner,[owner,m.objects[owner].ic]);
    rows.get(owner).push(index*256+1);
  }
  for(const [owner,t] of elided)add(owner,t,[]);
  for(const [f,supports] of hidden)add(f.owner,f.index,supports);
  for(const [f,supports] of bg.hidden)add(f.owner,f.index,supports);
  const rows=[];
  for(const {supports,rows:byOwner} of groups.values()){
    const ordered=[...byOwner.values()].sort((a,b)=>a[0]-b[0]);
    for(const row of ordered)row.splice(2,row.length-2,...row.slice(2).sort((a,b)=>a-b));
    rows.push([supports,encodeLayers(ordered)]);
  }
  const [sha,layers,baked=[]]=FACE_LAYERS[id];
  assert.equal(sha,m.sourceSha256);
  if(process.argv.includes('--verify'))assert.deepEqual(rows,baked,id);
  result[id]=rows.length?[sha,layers,rows]:[sha,layers];
  console.log(JSON.stringify({id,n,deg:elided.length,...stats,hidden:hidden.size,background:bg.hidden.size,closedBg:bg.stats.closed,groups:rows.length}));
}
if(write){
  assert.equal(Object.keys(result).length,25);
  const rows=Object.entries(result).map(([id,data])=>'  '+id+':'+JSON.stringify(data));
  writeFileSync('patches/native-stages/runtime/native-face-layers.mjs',
    '// Generated by node scripts/audit-inkwave-native-overlap.mjs --write then node scripts/audit-inkwave-native-interior.mjs --write\n'+
    '// Stage source SHA, face layers and optional interior runs with supporting shell owners.\n'+
    'export const FACE_LAYERS = {\n'+rows.join(',\n')+'\n};\n');
}
