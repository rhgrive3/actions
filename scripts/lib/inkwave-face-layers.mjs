// Offline only. Prioritize the authored keep/trim relation, then the playable
// surface over scenery. Distinct materials are never deleted by this pass.
import { getNativeZFightingProfile } from '../../patches/native-stages/runtime/native-zfighting-profiles.mjs';

function identical(a, i, b, j) {
  if (a.o.material !== b.o.material || a.o.collidable !== b.o.collidable ||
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

export function faceLayers(m, entries, pairs) {
  const duplicate = new Set(), graph = new Map(), priority = new Map();
  const names = new Set(), repeated = new Set();
  for (const o of m.objects) if (o.active) {
    if (names.has(o.name)) repeated.add(o.name);
    names.add(o.name);
  }
  const preferred = getNativeZFightingProfile(m.id)?.dedupPairs ?? [];
  const rank = new Map();
  for (const [keep,trim] of preferred) {
    rank.set(trim,Math.max(rank.get(trim)??0,1+(rank.get(keep)??0)));
  }
  const offsets = new Map();
  for (const [index,a] of entries.entries()) {
    if (!a) continue;
    const o=a.o;
    if (a.alpha || a.glass || o.grate || o.animated || o.dynamic || o.movable ||
        o.inkUnderlayMask || a.offset!=='0,0' || repeated.has(o.name)) continue;
    priority.set(index, (rank.get(o.name)??0)*8 + (o.background?4:0) + (o.collidable?0:2) + (o.paintable?0:1));
    offsets.set(index,o.io/3);
  }
  const connect=(id,index,t,other)=>{
    let row=graph.get(id);
    if (!row) graph.set(id,row={id,index,t,edges:[]});
    row.edges.push(other);
  };
  for (const [a,i,b,j,kind,area,opposite] of pairs) {
    if (opposite || kind==='near' || !offsets.has(a) || !offsets.has(b)) continue;
    const x=offsets.get(a)+i, y=offsets.get(b)+j;
    if (kind==='exact' && identical(entries[a],i,entries[b],j)) duplicate.add(Math.max(x,y));
    else if (area<1e-4) continue;
    connect(x,a,i,y); connect(y,b,j,x);
  }
  const rows = new Map(), layer = new Map();
  const order = [...graph.values()].sort((a,b)=>priority.get(a.index)-priority.get(b.index) ||
    a.index-b.index || b.edges.length-a.edges.length || a.t-b.t);
  for (const {id,index,t,edges} of order) {
    let used=0;
    for (const other of edges) if (layer.has(other)) used|=1<<layer.get(other);
    let depth=0;
    while (used & (1<<depth)) depth++;
    if (depth>=15) throw Error('Too many coincident layers in '+m.id);
    if (duplicate.has(id)) depth=15;
    else layer.set(id,depth);
    if (!depth) continue;
    if (!rows.has(index)) rows.set(index,[]);
    rows.get(index).push(t*16+depth);
  }
  return [...rows].sort(([a],[b])=>a-b).map(([index,values])=>
    [index,entries[index].i.length,...values.sort((a,b)=>a-b)]);
}

// 5 payload bits per character. A run header stores the number of untouched
// triangles and flags for a non-default layer and a length greater than one.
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
      while(end<edits.length && edits[end]===edits[end-1]+16)end++;
      const layer=edits[i]&15,run=end-i;
      put(1+((edits[i]>>>4)-next)*4+(layer===1?0:2)+(run>1?1:0));
      if(layer!==1)put(layer);
      if(run>1)put(run);
      next=(edits[end-1]>>>4)+1;
      i=end;
    }
    put(0);
  }
  return text;
}
