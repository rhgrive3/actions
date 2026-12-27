import * as THREE from '../inkwave-public/vendor/three/build/three.module.js';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {encodeRuns} from './plan-inkwave-legacy-depth.mjs';
import {shells,nativeInteriorFace} from './lib/inkwave-native-interior.mjs';

const source=readFileSync(new URL('../inkwave-public/src/world/legacy-depth.js',import.meta.url),'utf8');
const signature=Function('THREE',source.replace(/^import .*$/gm,'').replace(/^export /gm,'')+';return interiorSignature')(THREE);
const label=s=>s.name.split('/').at(-1);
const staticName=/^(?:props:(?:paint|metal|wood|rubber|gloss|glow|foliage|fence)(?:~ns)?(?:~roof)?|map3:.+|lamps:body|flags:poles|palms:trunk|level|grate)$/;
const eligible=s=>s.identity && !s.instanced && !s.layer && staticName.test(label(s));
const family=s=>label(s).split(':')[0];
const axes=[0,1,2];
function oriented(faces) {
  const edges=new Set();
  for(const {p} of faces)for(const j of axes){
    const a=p[j].join(','),b=p[(j+1)%3].join(',');
    if(!edges.delete(a+' '+b))edges.add(b+' '+a);
  }
  return !edges.size;
}

// Only exact seam welding. A complete triangle must lie in the kernel
// of an opaque, closed, orientable surface, including at concave notches.
export function classify(p,spans,depths,margin=.16) {
  assert.equal(depths.length*9,p.length,'incomplete depth capture');
  assert.ok(margin>=.16,'keep near-camera clearance');
  const removed=new Uint8Array(p.length/9),seen=new Uint8Array(removed.length);
  const info={triangles:removed.length,eligible:0,closed:0,degenerate:0,interior:0,shadowRetained:0};
  const groups=new Map(),peers=spans.map(()=>new Set());
  for(const [i,s] of spans.entries()){
    if(!eligible(s))continue;
    info.eligible+=s.count;
    const group=family(s);
    if(!groups.has(group))groups.set(group,[]);
    const faces=groups.get(group);
    const solid=s.side===0 && !s.alphaTest && !label(s).endsWith('~roof');
    for(let t=s.first;t<s.first+s.count;t++){
      const k=t*9;
      const same=(a,b)=>p[a]===p[b] && p[a+1]===p[b+1] && p[a+2]===p[b+2];
      if(same(k,k+3)||same(k,k+6)||same(k+3,k+6)){
        removed[t]=1;info.degenerate++;continue;
      }
      if(depths[t]||!['props','map3'].includes(group))continue;
      const f=nativeInteriorFace(axes.map(j=>[p[k+3*j],p[k+3*j+1],p[k+3*j+2]]),solid,true);
      f.t=t;f.span=i;faces.push(f);
    }
  }
  for(const faces of groups.values()){
    faces.sort((a,b)=>a.lo[0]-b.lo[0]);
    for(const shell of shells(faces.filter(f=>f.solid))){
      info.closed++;
      if(shell.some(f=>removed[f.t]))continue;
      const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
      for(const f of shell)for(const k of axes){
        lo[k]=Math.min(lo[k],f.lo[k]);hi[k]=Math.max(hi[k],f.hi[k]);
      }
      if(axes.some(k=>hi[k]-lo[k]<=2*margin)||!oriented(shell))continue;
      const planes=shell.map(({normal:[x,y,z],p:[a]})=>[x,y,z,x*a[0]+y*a[1]+z*a[2]-margin*Math.hypot(x,y,z)]);
      let l=0,r=faces.length;
      while(l<r){const m=(l+r)>>1;if(faces[m].lo[0]<lo[0]+margin)l=m+1;else r=m;}
      for(let j=l;j<faces.length;j++){
        const f=faces[j];
        if(f.lo[0]>hi[0]-margin)break;
        if(f.pinned||seen[f.t]||!axes.every(k=>lo[k]+margin<f.lo[k]&&f.hi[k]<hi[k]-margin))continue;
        if(!planes.every(([x,y,z,d])=>f.p.every(a=>x*a[0]+y*a[1]+z*a[2]<d)))continue;
        seen[f.t]=1;
        // Three's back-face shadow pass can see interior casters.
        if(spans[f.span].castShadow){info.shadowRetained++;continue;}
        removed[f.t]=1;info.interior++;
        for(const h of shell){
          h.pinned=true;
          if(h.span!==f.span)peers[f.span].add(h.span);
        }
      }
    }
  }
  return {removed,peers,info};
}

export function makeRows(p,spans,depths,margin) {
  const {removed,peers,info}=classify(p,spans,depths,margin);
  const sig=spans.map(s=>eligible(s)?signature(p.subarray(s.first*9,(s.first+s.count)*9)):null);
  const rows={};
  for(const [i,s] of spans.entries()){
    const values=removed.subarray(s.first,s.first+s.count);
    if(!values.includes(1))continue;
    const text=encodeRuns(values);
    const record=peers[i].size?[text,...[...peers[i]].map(j=>[label(spans[j]),sig[j]])]:text;
    assert.ok(!rows[label(s)]);
    rows[label(s)]={[sig[i]]:record};
  }
  return {rows,removed,info};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const dirs=process.argv.slice(2).filter(a=>!a.startsWith('--')),table={};
  for(const [q,dir] of dirs.entries()) {
    const read=f=>readFileSync(join(dir,f));
    for(const id of JSON.parse(read('layouts.json'))){
      assert.match(id,/^[a-z0-9_-]+$/i);
      const bytes=read(id+'.f32'),p=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
      const {spans,pruned}=JSON.parse(read(id+'.json'));
      assert.ok(!pruned,'generate from the pre-pruning depth capture');
      assert.ok(spans.every(s=>typeof s.identity==='boolean' && typeof s.castShadow==='boolean'),
        'Recapture the stage with shadow and transform metadata');
      const {rows,removed,info}=makeRows(p,spans,read(id+'.depths'));
      writeFileSync(join(dir,id+'.removed'),removed);
      const stage=table[id]??={};
      for(const [name,row] of Object.entries(rows)){
        const target=stage[name]??={};
        for(const [sig,entry] of Object.entries(row)){
          if(!target[sig])target[sig]=entry;
          else if(JSON.stringify(target[sig])!==JSON.stringify(entry))target[sig+':'+['high','medium','low'][q]]=entry;
        }
      }
      console.log(JSON.stringify({id,q,...info,bytes:JSON.stringify(rows).length}));
    }
  }
  if(process.argv.includes('--write')||process.argv.includes('--verify')){
    assert.equal(dirs.length,3); assert.equal(Object.keys(table).length,6);
    const url=new URL('../inkwave-public/src/world/legacy-depth-data.js',import.meta.url);
    const src=readFileSync(url,'utf8').split('// INTERIOR_RUNS')[0];
    const generated=src+'// INTERIOR_RUNS generated by scripts/plan-inkwave-legacy-interior.mjs\nexport const INTERIOR_RUNS = '+JSON.stringify(table,null,1)+';\n';
    if(process.argv.includes('--verify'))assert.equal(readFileSync(url,'utf8'),generated,'stale interior runs');
    else writeFileSync(url,generated);
  }
}
