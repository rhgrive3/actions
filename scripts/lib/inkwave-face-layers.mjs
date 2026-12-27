// Offline only. Prioritize the authored keep/trim relation, then the playable
// surface over scenery. Distinct materials are never deleted by this pass.
import { interiorOrder } from "./inkwave-face-overlap.mjs";
import { getNativeZFightingProfile } from '../../patches/native-stages/runtime/native-zfighting-profiles.mjs';

function identical(m, a, i, b, j) {
  // Some scenery is exported twice under different material labels. Require
  // the complete material record and the same background shadow bounds, not
  // just a shared colour texture. Alpha-tested copies still write depth.
  if (a.o.material !== b.o.material && !(a.o.background && b.o.background &&
      !a.o.collidable && a.o.bounds && JSON.stringify(a.o.bounds)===JSON.stringify(b.o.bounds) &&
      m.materials?.[a.o.material] &&
      JSON.stringify(m.materials[a.o.material])===JSON.stringify(m.materials[b.o.material]))) return false;
  if (a.o.collidable !== b.o.collidable ||
      a.o.background !== b.o.background || a.o.paintable !== b.o.paintable) return false;
  for (let shift=0; shift<3; shift++) {
    let same=true;
    for (let k=0; k<3 && same; k++) {
      const u=a.i[i*3+k]*8, v=b.i[j*3+(k+shift)%3]*8;
      for (let c=0; c<8; c++) if (!Object.is(a.v[u+c],b.v[v+c])) { same=false; break; }
    }
    if (same) return true;
  }
  return false;
}

// A byte selects the depth on each side of the primitive. 15
// remains reserved for deletion. The shader uses the geometric plane, so
// smoothing a corner does not switch the whole face to the opposite side.
export const faceDepths = [[0,0],[1,1],[2,2],[3,3],[4,4],[0,2],[2,0],[1,2],[2,1],
  [0,3],[3,0],[1,3],[3,1],[0,1],[1,0],[-1,-1]];

for(let i=16;i<=240;i++)faceDepths[i]=[Math.floor((i-16)/15),(i-16)%15];

function plane({v,i},t) {
  const a=i[t*3]*8,b=i[t*3+1]*8,c=i[t*3+2]*8;
  const u=v[b]-v[a],w=v[b+1]-v[a+1],s=v[b+2]-v[a+2];
  const r=v[c]-v[a],q=v[c+1]-v[a+1],h=v[c+2]-v[a+2];
  const x=w*h-s*q,y=s*r-u*h,z=u*q-w*r,len=Math.hypot(x,y,z);
  return [x/len,y/len,z/len,v[a],v[a+1],v[a+2]];
}

function sideOf([nx,ny,nz,x,y,z],{v,i},t) {
  let lo=Infinity,hi=-Infinity;
  for(let k=0;k<3;k++) {
    const p=i[t*3+k]*8;
    const d=(v[p]-x)*nx+(v[p+1]-y)*ny+(v[p+2]-z)*nz;
    lo=Math.min(lo,d);hi=Math.max(hi,d);
  }
  return lo>1e-7 ? 1 : hi < -1e-7 ? -1 : 0;
}

export function faceLayers(m, entries, pairs, why=new Map()) {
  const reasons=new Map();
  const duplicate = new Set(), graph = new Map(), priority = new Map();
  const names = new Set(), repeated = new Set();
  for (const o of m.objects) if (o.active) {
    if (names.has(o.name)) repeated.add(o.name);
    names.add(o.name);
  }
  const preferred = getNativeZFightingProfile(m.id)?.dedupPairs ?? [];
  const rank = new Map();
  for (const [keep,trim] of preferred) {
    // Legacy profile labels can be ambiguous in Lemuria. The sparse table
    // uses manifest index and source triangle ordinal, never the label.
    if(repeated.has(keep)||repeated.has(trim))continue;
    rank.set(trim,Math.max(rank.get(trim)??0,1+(rank.get(keep)??0)));
  }
  const offsets = new Map();
  for (const [index,a] of entries.entries()) {
    if (!a) continue;
    const o=a.o;
    const reason = a.glass?'glass':o.animated||o.dynamic||o.movable?'moving':
      o.inkUnderlayMask?'underlay':null;
    if(reason) {reasons.set(index,reason);continue;}
    priority.set(index, (rank.get(o.name)??0)*8 + (o.background?4:0) + (o.collidable?0:2) + (o.paintable?0:1));
    offsets.set(index,o.io/3);
  }
  const rows=new Map(), layer=new Map(), interior=[];
  const node=(id,index,t)=>{
    if(!graph.has(id))graph.set(id,{id,index,t,sides:[0,1].map(()=>({adj:[],before:[]}))});
    return graph.get(id);
  };
  for (const pair of pairs) {
    const [a,i,b,j,kind,,opposite]=pair;
    const reason=reasons.get(a)||reasons.get(b);
    if(reason){why.set(pair,reason);continue;}
    const x=offsets.get(a)+i, y=offsets.get(b)+j;
    const u=node(x,a,i),v=node(y,b,j);
    if (kind==='exact' && !opposite && !entries[a].o.grate && !entries[b].o.grate &&
        entries[a].offset===entries[b].offset && !!entries[a].alpha===!!entries[b].alpha &&
        identical(m,entries[a],i,entries[b],j)) {
      duplicate.add(Math.max(x,y));
      continue;
    }
    let order=0,partial=false;
    if(kind==='near'||opposite) {
      const p=plane(entries[a],i),q=plane(entries[b],j);
      const dot=p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
      if(opposite?dot>-.9999:dot<.9999){why.set(pair,'angled');continue;}
      if(kind==='near'){
        const sx=sideOf(p,entries[b],j),sy=sideOf(q,entries[a],i);
        if(!sx||!sy||(opposite?sx!==sy:sx===sy)){
          partial=true;
          order=interiorOrder(entries[a],i,entries[b],j,p,q);
          if(!order && !pair[7]){why.set(pair,'crossing');continue;}
          if(!order && opposite)order=-1;
        }else order=sx;
      } else order=-1; // each side shows its own artwork
    }
    // An existing polygon offset expresses a material priority on both
    // sides. Preserve its direction, even when a shared edge nearly meets.
    const offset=entries[a].offset!==entries[b].offset;
    const bias=offset ? Number(entries[a].offset.split(',')[0])-Number(entries[b].offset.split(',')[0]) ||
      Number(entries[a].offset.split(',')[1])-Number(entries[b].offset.split(',')[1]) : 0;
    for(let side=0;side<2;side++){
      const l=u.sides[side],r=v.sides[side^Number(opposite)];
      l.adj.push(r);r.adj.push(l);
      const d=bias || (side?-order:order);
      if(!d)continue;
      const [back,front]=d>0?[l,r]:[r,l];
      if(partial)interior.push([back,front]);
      else back.before.push(front);
    }
  }
  // A set of crossing slivers can form a cycle. Give fully separated
  // planes precedence, retaining a distinct rank even at cyclic joins.
  for(const [back,front] of interior){
    const reachable=new Set([front]);
    for(const v of reachable)for(const f of v.before)reachable.add(f);
    if(!reachable.has(back))back.before.push(front);
  }
  const order=[...graph.values()].sort((a,b)=>priority.get(a.index)-priority.get(b.index) ||
    a.index-b.index || b.sides[0].adj.length-a.sides[0].adj.length || a.t-b.t);
  function assign(s){
    if(s.depth!==undefined)return;
    if(s.visiting)throw Error('Cyclic depth constraint on '+m.id);
    s.visiting=true;
    let depth=0;
    for(const f of s.before){assign(f);depth=Math.max(depth,f.depth+1);}
    while(s.adj.some(n=>n.depth===depth))depth++;
    s.depth=depth;
  }
  for(const v of order)for(const side of v.sides)assign(side);
  for(const {id,sides:[a,b]} of order){
    const code=faceDepths.findIndex(([x,y])=>x===a.depth&&y===b.depth);
    if(code<0)throw Error('Depth code overflow on '+m.id+' '+[a.depth,b.depth]);
    layer.set(id,duplicate.has(id)?15:code);
  }
  for(const pair of pairs){
    if(why.has(pair))continue;
    const [a,i,b,j]=pair,x=layer.get(offsets.get(a)+i),y=layer.get(offsets.get(b)+j);
    why.set(pair,x===15||y===15?'removed':x>=5||y>=5?'directional':'ranked');
  }
  for(const [id,{index,t}] of graph) {
    const depth=layer.get(id);
    if (!depth) continue;
    if (!rows.has(index)) rows.set(index,[]);
    rows.get(index).push(t*256+depth);
  }
  return [...rows].sort(([a],[b])=>a-b).map(([index,values])=>
    [index,entries[index].i.length,...values.sort((a,b)=>a-b)]);
}

// 5 payload bits per character. A run header stores the number of untouched
// triangles, a short code for the common layers and a repeated-run bit.
export function encodeLayers(rows) {
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let text='',previous=0;
  const put=n=>{
    if(!Number.isSafeInteger(n)||n<0||n>=2**30)throw Error('Invalid layer delta');
    while(n>=32){text+=alphabet[32+(n&31)];n>>>=5;}
    text+=alphabet[n];
  };
  for(const [owner,length,...edits] of rows) {
    put(owner-previous);put(length/3);previous=owner;
    let next=0;
    for(let i=0;i<edits.length;) {
      let end=i+1;
      while(end<edits.length && edits[end]===edits[end-1]+256)end++;
      const layer=edits[i]&255,run=end-i;
      const tag=layer===1?0:layer===13?2:layer===14?4:6;
      put(1+((edits[i]>>>8)-next)*8+tag+(run>1?1:0));
      if(tag===6)put(layer);
      if(run>1)put(run);
      next=(edits[end-1]>>>8)+1;
      i=end;
    }
    put(0);
  }
  return text;
}
