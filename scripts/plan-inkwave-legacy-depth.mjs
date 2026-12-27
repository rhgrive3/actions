// Offline pass over every overlap, independent of camera visibility. Use the
// actual built, partitioned mesh order for every quality. Never discard a
// decorated triangle just because a different material covers part of it.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

export function encodeRuns(levels) {
  const bytes = [];
  function put(x) {
    while (x>=128) { bytes.push(128+(x&127)); x>>>=7; }
    bytes.push(x);
  }
  let next=0;
  for (let i=0;i<levels.length;) {
    const d=levels[i];
    if (!d) { i++; continue; }
    let end=i+1;
    while (levels[end]===d) end++;
    put(4*(i-next)+(d===1?0:2)+(end-i>1?1:0));
    if (d!==1) put(d);
    if (end-i>1) put(end-i);
    next=i=end;
  }
  return Buffer.from(bytes).toString('base64');
}

function signature(v) {
  const n=v.length/3;
  let hash=n;
  for (let i=0;i<n;i+=Math.ceil(n/64)) {
    for (let c=0;c<3;c++) hash=Math.imul(hash ^ Math.round(v[3*i+c]*64),16777619);
  }
  return n+'/'+(hash>>>0);
}

function normal(p,t) {
  const a=t*9;
  const u=p[a+3]-p[a],v=p[a+4]-p[a+1],w=p[a+5]-p[a+2];
  const r=p[a+6]-p[a],s=p[a+7]-p[a+1],l=p[a+8]-p[a+2];
  return [v*l-w*s,w*r-u*l,u*s-v*r];
}

// For a near pair only impose an order when all three vertices are on
// one side of the plane. Keep the already nearer face toward the viewer.
function sideOf(p,t,b) {
  const [x,y,z]=normal(p,t),a=9*t;
  const e=1e-6*Math.hypot(x,y,z);
  let min=Infinity,max=-Infinity;
  for (let k=9*b;k<9*b+9;k+=3) {
    const d=(p[k]-p[a])*x+(p[k+1]-p[a+1])*y+(p[k+2]-p[a+2])*z;
    min=Math.min(min,d); max=Math.max(max,d);
  }
  return min>e ? 1 : max < -e ? -1 : 0;
}
const managed = /^(?:Sea$|level$|grate$|props:(?!spin:|flags$|banners$|blink$|blob$)|map3:)/;
const name = span => span.name.split('/').at(-1);
function priority(mesh) {
  if (/signage|glow/.test(mesh)) return 0;
  if (mesh==='level'||mesh==='grate') return 1;
  if (/glass/.test(mesh)) return 3;
  return 2;
}

export function planScene(p,spans,pairs,deployed=null) {
  const owner = new Uint32Array(p.length/9);
  for (const [i,s] of spans.entries()) owner.fill(i,s.first,s.first+s.count);
  const graph=new Map(), stats={}, statuses=[], decals=[];
  const node=t=>{
    let r=graph.get(t);
    if (!r) {
      const mesh=name(spans[owner[t]]);
      r={t,mesh,priority:priority(mesh),adjacent:new Set(),front:new Set(),back:new Set()};
      graph.set(t,r);
    }
    return r;
  };
  function inspect([i,j,kind,,opposed,,category]) {
    const a=spans[owner[i]],b=spans[owner[j]];
    const x=name(a),y=name(b);
    if (opposed && a.side===b.side && a.side!==2) return 'culled';
    if (category==='layer' && (a.layer || b.layer)) {
      if (x===y || !/glass/.test(x+y)) return 'overlay';
    }
    if (!managed.test(x)||!managed.test(y)) return 'outside';
    const l=node(i),r=node(j);
    l.adjacent.add(r); r.adjacent.add(l);
    if (kind==='near') {
      const side=a.side!==2 ? sideOf(p,i,j) : b.side!==2 ? -sideOf(p,j,i) : !opposed ? sideOf(p,i,j) : 0;
      if (side) {
        const [front,back]=side>0 ? [r,l] : [l,r];
        if (a.side===2 && b.side===2) {
          decals.push({front,back,index:statuses.length});
          return 'near';
        }
        front.back.add(back); back.front.add(front);
        return 'ordered';
      }
      return 'near';
    }
    return 'coplanar';
  }
  for (const pair of pairs) {
    const status=inspect(pair);
    statuses.push(status);
    stats[status]=(stats[status]||0)+1;
  }
  // A double-sided decal can also meet a one-sided opaque frame.
  // Honor its authored front winding only if the frame order permits it.
  for (const {front,back,index} of decals) {
    const reachable=new Set([back]);
    for (const v of reachable) for (const next of v.back) reachable.add(next);
    if (reachable.has(front)) continue;
    front.back.add(back); back.front.add(front);
    statuses[index]='ordered';
    stats.near--; stats.ordered=(stats.ordered||0)+1;
  }
  const levels=new Uint8Array(owner.length);
  // Prefer inkable faces and keep consistent source order across a quad.
  // A new layer is needed only where the clipped interiors overlap.
  const sorted=[...graph.values()].sort((a,b)=>a.priority-b.priority || a.t-b.t);
  const done=new Set();
  let cycles=0;
  function assign(v) {
    if (done.has(v)) return;
    if (v.visiting) { cycles++; return; }
    v.visiting=true;
    let layer=0;
    for (const f of v.front) {
      assign(f);
      if (done.has(f)) layer=Math.max(layer,levels[f.t]+1);
    }
    const used=new Set();
    for (const a of v.adjacent) if (done.has(a)) used.add(levels[a.t]);
    while (used.has(layer)) layer++;
    if (layer>255) throw Error('Depth layer overflow');
    levels[v.t]=layer;
    done.add(v);
  }
  sorted.forEach(assign);
  for (const v of sorted) {
    for (const other of v.adjacent) assert.notEqual(levels[v.t],levels[other.t]);
    for (const f of v.front) assert.ok(levels[f.t]<levels[v.t],'inverted natural depth');
  }
  assert.equal(cycles,0);
  // Pruning can change tie-breaking in an independently recomputed graph.
  // Verify the original assignments on every surviving pair as well.
  if (deployed) {
    assert.equal(deployed.length,levels.length);
    for (const v of sorted) {
      for (const a of v.adjacent) assert.notEqual(deployed[v.t],deployed[a.t],'lost separation');
      for (const f of v.front) assert.ok(deployed[f.t]<deployed[v.t],'inverted deployed depth');
    }
  }
  const rows={};
  for (const s of spans) {
    const slice=levels.subarray(s.first,s.first+s.count);
    if (!slice.some(Boolean)) continue;
    // Sea is a reference plane. Only the submerged prop can be offset.
    assert.notEqual(name(s),'Sea','unexpected water surface correction');
    const key=signature(p.subarray(s.first*9,(s.first+s.count)*9));
    (rows[name(s)]??={})[key]=encodeRuns(slice);
  }
  return {rows,levels,statuses,stats:{...stats,triangles:owner.length,ranked:levels.reduce((n,d)=>n+!!d,0),max:levels.reduce((a,b)=>Math.max(a,b),0)}};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2), dirs=args.filter(a=>!a.startsWith('--'));
  const all={};
  const profiles=['high','medium','low'];
  for (const [index,root] of dirs.entries()) {
    const quality=profiles[index];
    const read=file=>readFileSync(join(root,file));
    for (const id of JSON.parse(read('layouts.json'))) {
      const bytes=read(id+'.f32'),p=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
      const {spans,pruned}=JSON.parse(read(id+'.json')),pairs=JSON.parse(read(id+'.pairs.json'));
      const check=args.includes('--check-survivors');
      if (args.includes('--write')) assert.ok(!pruned && !check,'generate before interior removal');
      const {rows,levels,stats,statuses}=planScene(p,spans,pairs,check?read(id+'.depths'):null);
      const result=all[id]??={};
      for (const [mesh,data] of Object.entries(rows)) {
        const dest=result[mesh]??={};
        for (const [key,value] of Object.entries(data)) {
          if (!(key in dest)) dest[key]=value;
          else if (dest[key]!==value) dest[key+':'+quality]=value;
        }
      }
      if (args.includes('--verify')) assert.ok(Buffer.from(levels).equals(read(id+'.depths')),id+' deployed layers differ');
      writeFileSync(join(root,id+'.planned'),levels);
      writeFileSync(join(root,id+'.classification.json'),JSON.stringify(statuses));
      console.log(JSON.stringify({root,id,...stats}));
    }
  }
  if (args.includes('--write')) {
    assert.equal(Object.keys(all).length,6);
    assert.equal(dirs.length,3);
    const file=new URL('../inkwave-public/src/world/legacy-depth-data.js',import.meta.url);
    const source=readFileSync(file,'utf8'), marker=source.indexOf('// INTERIOR_RUNS');
    assert.ok(marker>=0,'missing interior plan marker');
    writeFileSync(file,
      '// Generated by scripts/plan-inkwave-legacy-depth.mjs. Keyed by mesh and tessellation.\nexport const DEPTH_RUNS = '+JSON.stringify(all,null,1)+';\n'+source.slice(marker));
  }
}
