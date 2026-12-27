// Node scripts/audit-inkwave-native-overlap.mjs [stage ...]
// Use the actual display plan, including existing baked and runtime corrections.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { auditChunk } from './lib/inkwave-native-audit-chunk.mjs';
import { prepareNativeZFightingPlan } from '../patches/native-stages/runtime/native-zfighting.mjs';
import { faceDepths, faceLayers, encodeLayers } from './lib/inkwave-face-layers.mjs';
import { scanOverlap } from './lib/inkwave-face-overlap.mjs';

const render = readFileSync(new URL('../patches/native-stages/runtime/native-render.mjs',import.meta.url),'utf8');
const ghost = Function(render.slice(render.indexOf('const NATIVE_GHOST_PROXY_RE'),render.indexOf('export function nativeDisplay('))
  .replace('export function isNative','function isNative')+'return isNativeGhostVisual;')();
const root = new URL('../native-prebuilt/', import.meta.url);
const layers = {}, write = process.argv.includes('--write'), details = process.argv.includes('--pairs');
const stages = process.argv.slice(2).filter(id => !id.startsWith('--'));
if (write && stages.length) throw Error('Regenerate all stages together');
if (!stages.length) stages.push(...readdirSync(root).filter(id => id !== 'packs' && /^[a-z]+$/.test(id)).sort());
for (const id of stages) {
  const dir = new URL(id+'/',root), {manifest:m,arrays} = JSON.parse(readFileSync(new URL('stage.json',dir)));
  const get = (name,ctor) => {
    const buffer = Buffer.concat(arrays[name].chunks.map(chunk=>auditChunk(id,chunk)));
    return new ctor(buffer.buffer,buffer.byteOffset,buffer.byteLength/4);
  };
  const vb = get('vertices',Float32Array), ib = get('indices',Uint32Array);
  const ghosts = new Set(m.objects.filter(o => o.active && ghost(o,m.materials[o.material])).map(o => o.name));
  const plan = prepareNativeZFightingPlan(m,vb,ib,null,{skipBackToBack:ghosts,skipOccluders:ghosts});
  const owner = new Uint32Array(ib.length/3), local = new Uint32Array(ib.length/3);
  const p = new Float32Array(ib.length*3), entries = [];
  let count = 0;
  for (const [index,o] of m.objects.entries()) {
    if (!o.active || ghosts.has(o.name) || plan.hiddenObjects.has(o.name)) continue;
    const ov = plan.overrideByObject.get(o.name);
    const v = ov?.vb ?? vb.subarray(o.vo*8,8*(o.vo+o.vc)), i = ov?.ib ?? ib.subarray(o.io,o.io+o.ic);
    const src = m.materials[o.material] ?? {}, bias = plan.biasByObject.get(o.name);
    entries[index] = {o,v,i,offset:[bias?.polygonOffsetFactor||0,bias?.polygonOffsetUnits||0].join(','),
      glass:!!(o.glass||/_Water$/.test(o.material)),alpha:!!(src.hasAlpha||src.maps?.opacity)};
    for (let k = 0; k < i.length; k+=3) {
      owner[count] = index; local[count] = k/3;
      for (let l = 0; l < 3; l++) {
        const a = 8*i[k+l], b = 9*count+3*l;
        p[b] = v[a]; p[b+1] = v[a+1]; p[b+2] = v[a+2];
      }
      count++;
    }
  }
  const pairs = [], categories = {};
  const result = scanOverlap(p.subarray(0,9*count), (i,j,kind,area,opposite,gap) => {
    const a = entries[owner[i]], b = entries[owner[j]];
    const category = a.glass||b.glass ? 'glass' : a.offset !== b.offset ? 'offset' :
      a.alpha||b.alpha ? 'alpha' : a === b ? 'sameObject' : a.o.material===b.o.material ? 'sameMaterial' : 'other';
    const key = [kind,category,opposite?'opposite':'same'].join('/');
    const s = categories[key] ??= {count:0,area:0};
    s.count++; s.area+=area;
    pairs.push([owner[i],local[i],owner[j],local[j],kind,area,opposite,gap,category]);
  });
  const why=new Map(), edits = faceLayers(m,entries,pairs,why);
  const ranks = new Map(), remove = new Set();
  for (const [owner,,...values] of edits) for (const value of values) {
    const key = owner+','+(value>>>8);
    if ((value&255)===15) remove.add(key);
    else ranks.set(key,value&255);
  }
  const decisions={}, byKind={};
  let resolved=0,removedPairs=0,directional=0;
  for(const pair of pairs){
    const reason=why.get(pair);
    if(!reason)throw Error('Unclassified pair on '+id);
    decisions[reason]=(decisions[reason]??0)+1;
    const row=byKind[pair[4]]??={};
    row[reason]=(row[reason]??0)+1;
    if(reason==='directional')directional++;
    if(details)pair.push(reason);
  }
  for (const pair of pairs) {
    const [a,i,b,j]=pair,x=a+','+i,y=b+','+j;
    const A=ranks.get(x)??0,B=ranks.get(y)??0,reason=why.get(pair);
    if(remove.has(x)||remove.has(y))removedPairs++;
    else if((reason==='ranked'||reason==='directional') && faceDepths[A].every((d,s)=>d!==faceDepths[B][s^Number(pair[6])]))resolved++;
  }
  if(removedPairs!==(decisions.removed??0)||resolved!==(decisions.ranked??0)+directional)throw Error('Layer assignment mismatch on '+id);
  // Runtime underlays can disqualify a keep object and restore trimmed faces.
  // Pin to the original source ordinals and project through the live trim mask.
  layers[id]=[m.sourceSha256,...edits.map(([index,length,...values])=>{
    const o=m.objects[index], dropped=plan.overrideByObject.get(o.name)?.dropped;
    if(!dropped)return [index,length,...values];
    let face=0,kept=0;
    return [index,o.ic,...values.map(value=>{
      while(kept<(value>>>8)||dropped[face]){
        if(!dropped[face])kept++;
        face++;
      }
      if(face>=dropped.length)throw Error('Bad source ordinal on '+id);
      return face*256+(value&255);
    })];
  })];
  console.log(JSON.stringify({id,...result,removed:remove.size,ranked:ranks.size,removedPairs,resolved,directional,decisions,byKind,categories,...(details?{pairs}:{})}));
}
if (write) {
  // The interior certificates are derived from the new layer table. Never
  // carry certificates across a change to depth or trim ownership.
  console.error('Next regenerate hidden triangles: node scripts/audit-inkwave-native-interior.mjs --write');
  if (Object.keys(layers).length!==25) throw Error('Missing stage');
  const rows=Object.entries(layers).map(([id,[sha,...edits]]) =>
    '  '+id+':'+JSON.stringify([sha,encodeLayers(edits)]));
  writeFileSync(new URL('../patches/native-stages/runtime/native-face-layers.mjs',import.meta.url),
    '// Generated by node scripts/audit-inkwave-native-overlap.mjs --write\n'+
    '// Stage source SHA and sparse runs of source triangles. See decodeFaceLayers.\n'+
    'export const FACE_LAYERS = {\n'+rows.join(',\n')+'\n};\n');
}
