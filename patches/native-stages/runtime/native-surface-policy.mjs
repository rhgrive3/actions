// Component-level errata for a verified display export. Names admit the source
// owner, not its paint behaviour. A receipt matches an entire edge-connected
// component, never a material, coordinate box, triangle ordinal or chart ID.
// The synchronous level constructor and Worker reconstruction use the existing
// repository SHA-256 implementation from the material geometry observer. Only
// components of the receipt's exact triangle count are hashed; no mesh payload
// is embedded in the application. The test independently uses node:crypto.
 const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];

 function verifiedGeometrySha(bytes){
  const n=bytes.length,p=new Uint8Array(Math.ceil((n+9)/64)*64);p.set(bytes);p[n]=128;
  const dv=new DataView(p.buffer);dv.setUint32(p.length-4,n*8);dv.setUint32(p.length-8,Math.floor(n/536870912));
  const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19],w=new Uint32Array(64),rr=(x,k)=>(x>>>k)|(x<<(32-k));
  for(let j=0;j<p.length;j+=64){for(let i=0;i<16;i++)w[i]=dv.getUint32(j+i*4);for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2];w[i]=(w[i-16]+(rr(x,7)^rr(x,18)^(x>>>3))+w[i-7]+(rr(y,17)^rr(y,19)^(y>>>10)))>>>0;}
   let [a,b,c,d,e,f,g,z]=h;for(let i=0;i<64;i++){const t1=(z+(rr(e,6)^rr(e,11)^rr(e,25))+((e&f)^((~e)&g))+K[i]+w[i])>>>0,t2=((rr(a,2)^rr(a,13)^rr(a,22))+((a&b)^(a&c)^(b&c)))>>>0;z=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}
   for(const [i,x]of[a,b,c,d,e,f,g,z].entries())h[i]=(h[i]+x)>>>0;
  }return h.map(x=>x.toString(16).padStart(8,'0')).join('');
 }
export const SOURCE_SURFACE_RULES=Object.freeze({
 inkblot:{source:'bef74ead213cfc4c041820319dbac7ab702d5f0f2df86db8369b162879f8b4f3',tree:'ffa36b9ffb6e80907594776996b94d00b0cbacde',
 // Candidate indices are a fast *locator only* for this authenticated prebuilt.
 // Offline audit compares whole-owner closure; runtime still checks both full
 // component digests, owner, face membership and all gameplay flags.
 cooked:'a4b40c2af3f6cf60beaa3f415b4c2dabd58151cd76d4d6597c8201c612dd40d8',
 groups:[{first:106923,length:20,faces:[16757,16758,16759,16760,16860,16861,16862,16863,16864,16865,16905,16906,16907,16908],owner:'Fld_Upland03_Vinyl10_1__VinylClear',count:10,keys:['340ec42ac5b390cb026fe3318979496089ebcd0a18d0000b7022e05784aecc90','f4f3f8a24464fdb72d237d269c7da8bb56d1b2a5e9ec5a45c1e8c02682b231db']}],
 // This source uses the common Pnt geometry even in locally calibrated ranked
 // layouts. The retail Clam Blitz lead image shows the reflective ramp beside
 // the crate, NOT the front-of-goal tiled ramp. See the report for both shots.
 evidence:'https://appmedia.jp/wp-content/uploads/2022/10/image-2022-10-17T195709.222.webp'},
});
function componentKeys(data,oi,count,digest,first=0,end=data.objectIds.length){
 const T=data.triangles,O=data.objectIds,words=new Uint32Array(T.buffer,T.byteOffset,T.length);
 const hex=w=>(w===0x80000000?0:w).toString(16).padStart(8,'0');
 const byEdge=new Map(),verts=[],ids=[],parent=[],find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 for(let t=first;t<end;t++)if(O[t]===oi){
  const i=ids.length,keys=[];ids.push(t);parent.push(i);
  for(let k=t*9;k<t*9+9;k+=3)keys.push(hex(words[k])+hex(words[k+1])+hex(words[k+2]));
  verts.push(keys);
  for(let j=0;j<3;j++){const a=keys[j],b=keys[(j+1)%3],edge=a<b?a+'/'+b:b+'/'+a;
   const prev=byEdge.get(edge);if(prev===undefined)byEdge.set(edge,i);else parent[find(i)]=find(prev);}
 }
 const parts=new Map();for(let i=0;i<ids.length;i++){const root=find(i);let p=parts.get(root);if(!p)parts.set(root,p=[]);p.push(i);}
 return [...parts.values()].filter(indices=>indices.length===count).map(indices=>{
  const vs=[...new Set(indices.flatMap(i=>verts[i]))].sort(),lookup=new Map(vs.map((v,i)=>[v,i]));
  const ts=indices.map(i=>verts[i].map(v=>lookup.get(v)).sort((a,b)=>a-b).join(',')).sort();
  return {key:digest(new TextEncoder().encode(vs.join('/')+'|'+ts.join('/'))),ids:indices.map(i=>ids[i])};
 });
}
// Worker packets retain live physics triangles, faces and their lists but not
// display vertices. Resolve independently on both paths. Corrected packets
// are idempotent: no buffers copied and no grid/face renumbering.
export function applyNativeSurfacePolicy(data,{audit=false,digest=verifiedGeometrySha}={}){
 const m=data?.manifest,spec=Object.hasOwn(SOURCE_SURFACE_RULES,m?.id)?SOURCE_SURFACE_RULES[m.id]:null;if(!spec)return null;
 if(m.sourceSha256!==spec.source||m.tree!==spec.tree||m.sourceMode!=='browser-direct'||m.ruleStatus!=='Pnt display only; ranked objectives are local calibration'){if(audit)throw Error('Unreviewed source for native surface policy: '+m.id);return null;}
 const fail=s=>{throw Error('Native surface policy '+m.id+': '+s);};
 const cooked=data.sourceMetrics?.prebuilt===true&&data.sourceMetrics.sourceStageSha256===spec.cooked;
 const triangles=new Set(),faces=new Set(),ownerIds=new Set(),cookedFaces=cooked?[]:null;
 for(const group of spec.groups){
  const owners=m.objects.map((o,i)=>o.name===group.owner&&o.active&&o.collidable?i:-1).filter(i=>i>=0);
  if(owners.length!==1)fail('missing or ambiguous source owner');
  const oi=owners[0],sources=cooked?componentKeys(data,oi,group.count,digest,group.first,group.first+group.length):componentKeys(data,oi,group.count,digest);
  ownerIds.add(oi);if(cooked)cookedFaces.push(...group.faces);
  for(const key of group.keys){const matching=sources.filter(s=>s.key===key);if(matching.length!==1)fail('missing, changed or ambiguous source component');
   for(const ti of matching[0].ids){if(triangles.has(ti)||(data.flags[ti]&13)!==1)fail('duplicate target or unexpected collision flags');triangles.add(ti);}
  }
 }
 const blocks=new Map();
 for(const id of cookedFaces||m.faces.keys()){
  const f=m.faces[id];if(!f)fail('missing reviewed chart');if(!ownerIds.has(f.object)||!f.triangles?.some(t=>triangles.has(t)))continue;
  if(f.triangles.some(t=>!triangles.has(t)))fail('mixed chart requires splitting in the stage bake');
  faces.add(id);for(const t of f.triangles){if(blocks.has(t)||(data.triangleFace[t]!==-1&&data.triangleFace[t]!==id))fail('invalid chart mapping');blocks.set(t,id);}
 }
 if(blocks.size!==triangles.size)fail('unaccounted source chart');
 let flags=data.flags,tf=data.triangleFace,mask=data.mask;
 for(const t of triangles){if(flags[t]&2){if(flags===data.flags)flags=flags.slice();flags[t]&=~2;}
  if(tf[t]>=0){if(tf===data.triangleFace)tf=tf.slice();tf[t]=-1;}}
 for(const id of faces){const f=m.faces[id],end=f.grid+f.nu*f.nv;
  if(!Number.isSafeInteger(end)||f.grid<0||end>mask.length)fail('invalid grid span');
  if(mask.subarray(f.grid,end).some(v=>v)){if(mask===data.mask)mask=mask.slice();mask.fill(0,f.grid,end);}}
 data.flags=flags;data.triangleFace=tf;data.mask=mask;return {triangles,faces,blocks};
}
