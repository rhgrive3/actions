// 1. node scripts/audit-inkwave-native-overlap.mjs --pairs > /tmp/native-pairs.jsonl
// 2. node scripts/check-inkwave-native-depth-browser.mjs /tmp/native-pairs.jsonl [--masks=DIR] [--pairs]
// 3. node scripts/check-inkwave-native-depth-browser.mjs --legacy <verified directory> --verify
// --masks replays NativeLevel masks saved by check-inkwave-native-face-layers.
// Rasterize a patch around one interior point of each intersection, projected
// along its dominant axis. No visibility claim: the two surfaces are isolated,
// both cutouts pass alpha test. Tests the layer alone without polygonOffset,
// texture sampling, animation or glass/underlay compositing.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {prepareNativeZFightingPlan} from '../patches/native-stages/runtime/native-zfighting.mjs';
import {isOpaquePlate} from '../patches/native-stages/runtime/native-solid-plates.mjs';

import {faceDepths} from './lib/inkwave-face-layers.mjs';

const table=faceDepths.slice(0,15);
const maskDir=process.argv.find(s=>s.startsWith('--masks='))?.slice(8);
const legacy=process.argv[2]==='--legacy'?process.argv[3]:null;
const inputs=legacy?[]:fs.readFileSync(process.argv[2],'utf8').trim().split('\n').map(line=>JSON.parse(line));
const render=fs.readFileSync('patches/native-stages/runtime/native-render.mjs','utf8');
const ghost=Function(render.slice(render.indexOf('const NATIVE_GHOST_PROXY_RE'),render.indexOf('export function nativeDisplay('))
 .replace('export function isNative','function isNative')+'return isNativeGhostVisual;')();
const excluded={},stages=new Set();
const out=[],samples=[];
const minus=(p,q)=>p.map((v,i)=>v-q[i]),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
function cross([a,b,c],[d,e,f]){return [b*f-c*e,c*d-a*f,a*e-b*d];}
function clipSample(a,b){
 const planes=[a,b].map(t=>cross(minus(t[1],t[0]),minus(t[2],t[0])));
 let k=Math.abs(planes[1][0])>Math.abs(planes[1][1])?0:1;if(Math.abs(planes[1][2])>Math.abs(planes[1][k]))k=2; const u=(k+1)%3,v=(k+2)%3;
 const side=(x,y,p)=>((y[u]-x[u])*(p[v]-x[v])-(y[v]-x[v])*(p[u]-x[u]))*Math.sign(planes[1][k]);
 let poly=a;
 for(let j=0;j<3;j++){
  let next=[],prev=poly.at(-1);
  if(!prev)return;
  const x=b[j],y=b[(j+1)%3];let last=side(x,y,prev);
  for(const p of poly){
   const cur=side(x,y,p);
   if((last<0)!==(cur<0))next.push(p.map((val,i)=>prev[i]+last/(last-cur)*(val-prev[i])));
   if(cur>=0)next.push(p);
   prev=p;last=cur;
  }
  poly=next;
 }
 if(poly.length<3)return;
 const q=[0,1,2].map(l=>poly.reduce((sum,p)=>sum+p[l],0)/poly.length);
 // The shared interior point cuts each source triangle in the dominant-axis
 // projection. Keep both actual planes, and take a square wholly inside both.
 let radius=.01;
 for(const t of [a,b])for(let j=0;j<3;j++){
  const x=t[j],y=t[(j+1)%3];
  radius=Math.min(radius,.4*Math.abs(side(x,y,q))/(Math.abs(y[u]-x[u])+Math.abs(y[v]-x[v])));
 }
 if(!(radius>0))return;
 const z0=[a,b].map((t,i)=>-dot(minus(q,t[0]),planes[i])/planes[i][k]);
 const corner=(i,x,y)=>z0[i]-z0[0]-radius*(x*planes[i][u]+y*planes[i][v])/planes[i][k];
 return planes.map((n,i)=>[corner(i,-1,-1),corner(i,1,-1),corner(i,0,1),Math.round(127*n[k]/Math.hypot(...n))]);
}


for(const {id,pairs,exact,coplanar,near} of inputs){
 assert.ok(/^[a-z]+$/.test(id)&&!stages.has(id));
 stages.add(id);
 assert.equal(pairs?.length,exact+coplanar+near,'use --pairs when generating the input');
 const dir='native-prebuilt/'+id+'/',{manifest:m,arrays}=JSON.parse(fs.readFileSync(dir+'stage.json'));
 const load=(name,ctor)=>{
  const bytes=Buffer.concat(arrays[name].chunks.map(c=>{
   const chunk=fs.readFileSync(dir+c.file);
   assert.equal(createHash('sha256').update(chunk).digest('hex'),c.sha256,id+'/'+c.file);
   return chunk;
  }));
  return new ctor(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
 };
 const vertices=load('vertices',Float32Array),indices=load('indices',Uint32Array);
 const ghosts=new Set(m.objects.filter(o=>o.active&&ghost(o,m.materials[o.material])).map(o=>o.name));
 const makePlan=()=>prepareNativeZFightingPlan(m,vertices,indices,null,{skipBackToBack:ghosts,skipOccluders:ghosts});
 const original=makePlan();
 if(maskDir){
  const masks=JSON.parse(fs.readFileSync(maskDir+'/'+id+'.mask'));
  assert.equal(masks.length,m.objects.length);
  m.objects.forEach((o,i)=>{
   if(masks[i]){
    assert.equal(masks[i].length,o.ic/3);
    o.inkUnderlayMask=Uint8Array.from(masks[i]);
   }
   if(o.collidable&&isOpaquePlate(o,m.materials[o.material]))o.grate=false;
  });
 }
 const plan=maskDir?makePlan():original;
 assert.ok(plan.layers?.size,id+' has no active layer table');
 const entries=m.objects.map(o=>{
  const ov=plan.overrideByObject.get(o.name),prior=original.overrideByObject.get(o.name);
  const v=ov?.vb??vertices.subarray(o.vo*8),i=ov?.ib??indices.subarray(o.io,o.io+o.ic);
  const levels=new Uint8Array(i.length/3),row=plan.layers.get(o);
  if(row){
   assert.equal(row[1],i.length,o.name);
   for(const value of row.slice(2)){
    assert.ok((value>>>8)<levels.length&&(value&255)>0&&(value&255)<=240,o.name+' invalid edit');
    levels[value>>>8]=value&255;
   }
  }
  let mask=o.inkUnderlayMask,remap;
  if(mask&&ov?.dropped)mask=mask.filter((_,k)=>!ov.dropped[k]);
  if(maskDir&&(prior?.dropped||ov?.dropped)){
   // Excluding an ink underlay as an occluder can restore earlier triangles.
   remap=[];let now=0;
   for(let t=0;t<o.ic/3;t++){
    if(!prior?.dropped?.[t])remap.push(ov?.dropped?.[t]?-1:now);
    if(!ov?.dropped?.[t])now++;
   }
  }
  const triangle=t=>[0,1,2].map(k=>Array.from(v.subarray(i[t*3+k]*8,i[t*3+k]*8+3)));
  return {levels,mask,remap,triangle};
 });
 for(const [a,i,b,j,kind,area,opposite,gap,category,reason] of pairs){
  const x=entries[a],y=entries[b],u=x.remap?.[i]??i,v=y.remap?.[j]??j;
  const A=x.levels[u],B=y.levels[v];
  const skip=u<0||v<0||A===15||B===15?'removed':x.mask?.[u]||y.mask?.[v]?'inkUnderlay':
    ['offset','glass','grate','moving'].includes(reason)?reason:null;
  if(skip){excluded[skip]=(excluded[skip]??0)+1;continue;}
  assert.ok(Number.isInteger(A)&&Number.isInteger(B),id+' invalid source ordinal');
  const patch=clipSample(x.triangle(u),y.triangle(v));
  assert.ok(patch,[id,a,i,b,j].join('/'));
  samples.push(...patch[0],A,...patch[1],B);
  out.push([id,a,i,b,j,kind,area,opposite,gap,category,reason,A,B]);
 }
}
if(legacy){
 for(const id of JSON.parse(fs.readFileSync(legacy+'/layouts.json'))){
  assert.ok(/^[a-z]+$/.test(id)&&!stages.has(id));
  stages.add(id);
  const read=ext=>fs.readFileSync(legacy+'/'+id+'.'+ext);
  const pairs=JSON.parse(read('pairs.json')),status=JSON.parse(read('classification.json'));
  const {spans}=JSON.parse(read('json'));
  const positions=read('f32'),levels=read('depths');
  const v=new Float32Array(positions.buffer,positions.byteOffset,positions.length/4);
  const sides=new Uint8Array(levels.length);
  for(const s of spans)sides.fill(s.side,s.first,s.first+s.count);
  const triangle=t=>[0,1,2].map(k=>Array.from(v.subarray(9*t+k*3,9*t+k*3+3)));
  for(const [idx,[i,j,kind,area,opposite,gap,category]] of pairs.entries()){
   const reason=status[idx];
   if(['culled','outside','overlay'].includes(reason)){
    excluded[reason]=(excluded[reason]??0)+1;
    continue;
   }
   const patch=clipSample(triangle(i),triangle(j));
   assert.ok(patch,[id,i,j].join('/'));
   // Ignore a view only if one of the two faces is culled in that direction.
   let mask=255;
   for(const [n,t] of [i,j].entries()){
    if(sides[t]!==2)mask&=(patch[n][3]>0)===(sides[t]===0)?85:170;
    samples.push(...patch[n],256+levels[t]+(sides[t]===2?256:0));
   }
   out.push([id,null,i,null,j,kind,area,opposite,gap,category,reason,levels[i],levels[j],mask]);
  }
 }
}
const data=Buffer.from(new Float32Array(samples).buffer);
assert.ok(out.length>0);
const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--enable-unsafe-swiftshader','--disable-dev-shm-usage','--use-angle=swiftshader']});
try{
const page=await b.newPage();
await page.route('http://probe.local/**',r=>r.fulfill(r.request().url().endsWith('bin')?{body:data,contentType:'application/octet-stream'}:{body:'OK',contentType:'text/html'}));
await page.goto('http://probe.local/');
const test=await page.evaluate(async table=>{
 const bytes=await (await fetch('/points.bin')).arrayBuffer();
 const n=bytes.byteLength/40,w=512,h=2**Math.max(0,Math.ceil(Math.log2(n/w)));
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 const gl=canvas.getContext('webgl2',{antialias:false,depth:true,preserveDrawingBuffer:true});
 const program=gl.createProgram();
 function add(type,text){
  const sh=gl.createShader(type);
  gl.shaderSource(sh,'#version 300 es\nprecision highp float;\n'+text);
  gl.compileShader(sh);
  if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
  gl.attachShader(program,sh);
 }
 add(gl.VERTEX_SHADER,`
 layout(location=0) in vec4 plane;
 layout(location=1) in float layer;
 uniform float distanceEye,dir;
 uniform vec2 wh,steps[15];
 void main(){
   int k=gl_VertexID%3,id=gl_VertexID/3;
   vec2 offset=k==0?vec2(-.43,-.43):k==1?vec2(.43,-.43):vec2(0.,.43);
   vec2 center=(vec2(id%512,id/512)+.5)*2./wh-1.;
   float z=distanceEye-dir*plane[k];
   int code=int(layer);
   // Extended codes pack the two depths in base 15. Evaluate the winding
   // from the clipped source planes, independently of smoothed normals.
   vec2 levels;
   if(code<15)levels=steps[code];
   else levels=vec2((code-16)/15,(code-16)%15);
   float stepZ=levels[plane.w*dir>0.?0:1];
   gl_Position=vec4(center*z+offset*(2.*distanceEye)/wh,(6500.+.15)/(6500.-.15)*z-2.*6500.*.15/(6500.-.15),z);
   if(code>=256){
     float offset=code>=512 ? min(.00014,.00045/max(1.,gl_Position.w)) : min(.001,.0024/max(1.,gl_Position.w));
     gl_Position.z+=float(code%256)*(offset+gl_Position.w*(24./16777216.));
   }else gl_Position.z+=stepZ*(min(.00018,.002/max(1.,gl_Position.w))+(8./16777216.)*gl_Position.w);
 }`);
 add(gl.FRAGMENT_SHADER,'uniform float color;out vec4 c;void main(){c=vec4(color,1.-color,0.,1.);}');
 gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
 const loc=s=>gl.getUniformLocation(program,s);
 gl.uniform2fv(loc('steps[0]'),table.flat());
 gl.uniform2f(loc('wh'),w,h);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());const raw=new Float32Array(bytes),expanded=new Float32Array(n*30);
 for(let j=0;j<n;j++)for(let l=0;l<3;l++)for(let m=0;m<10;m++)expanded[30*j+10*l+m]=raw[10*j+m];
 gl.bufferData(gl.ARRAY_BUFFER,expanded,gl.STATIC_DRAW);
 for(let i=0;i<2;i++){gl.enableVertexAttribArray(i);gl.vertexAttribDivisor(i,0)}
 const color=loc('color');
 function draw(side){
  gl.uniform1f(color,side);
  gl.vertexAttribPointer(0,4,gl.FLOAT,false,40,side*20);
  gl.vertexAttribPointer(1,1,gl.FLOAT,false,40,side*20+16);
  gl.drawArrays(gl.TRIANGLES,0,3*n);
 }
 const u=new Uint8Array(w*h*4),v=u.slice(),first=new Uint8Array(n),second=first.slice(),missing=first.slice();
 let k=0;
 for(const z of [4,16,64,192])for(const sign of [1,-1]){
   gl.uniform1f(loc('distanceEye'),z);gl.uniform1f(loc('dir'),sign);
   gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);draw(0);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,u);
   gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);draw(1);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,v);
   for(let i=0;i<n;i++)if(!u[4*i+1]||!v[4*i])missing[i]|=1<<k;
   draw(0);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,u);
   gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);draw(0);draw(1);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,v);
   for(let i=0;i<n;i++){if(u[4*i])first[i]|=1<<k;if(v[4*i])second[i]|=1<<k;}
   k++;
 }
 const encode=x=>btoa(Array.from(x,n=>String.fromCharCode(n)).join(''));
 return {n,bits:gl.getParameter(gl.DEPTH_BITS),error:gl.getError(),first:encode(first),second:encode(second),missing:encode(missing)};
},table);
const {first,second,missing,...metrics}=test;
const [a,secondBytes,c]=[first,second,missing].map(s=>Buffer.from(s,'base64'));
assert.equal(metrics.error,0);
assert.equal(metrics.n,out.length);
const counts={};
const record=(key,ties)=>{
 const row=counts[key]??={pairs:0,unstable:0,byDistance:[0,0,0,0]};
 row.pairs++;
 if(ties)row.unstable++;
 for(let i=0;i<4;i++)if((ties>>(2*i))&3)row.byDistance[i]++;
};
for(const [i,row] of out.entries()){
 assert.equal(c[i],0,'missing sample coverage '+row.slice(0,5).join('/'));
 const [id,,,,,kind,,opposite,,category,reason]=row;
 const ties=(a[i]^secondBytes[i])&(row[13]??255);
 const group=legacy||['ranked','directional'].includes(reason)?'adjusted':'other';
 for(const key of ['all',group,group+'/'+kind,group+'/'+(opposite?'opposite':'same'),
     'reason/'+reason,'material/'+category,'stage/'+id])record(key,ties);
 if(process.argv.includes('--pairs'))console.log(JSON.stringify([...row,a[i],secondBytes[i]]));
}
console.log(JSON.stringify({stages:stages.size,withMasks:!!maskDir,distances:[4,16,64,192],...metrics,excluded,counts}));
if(process.argv.includes('--verify')){
 assert.equal(metrics.bits,24);
 assert.equal(stages.size,legacy?6:25);
 assert.equal(counts.all.unstable,0);
}
}finally{await b.close()}
