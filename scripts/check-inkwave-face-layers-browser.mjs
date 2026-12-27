// Probe three mechanically identified intersections. Render the real triangle
// positions with contrasting emissive materials, then reverse draw order.
// Inspect the center crop in both orders, also requiring actual two-face
// coverage and the intended winner. Run from repo root with LFS geometry.
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as z from '../patches/native-stages/runtime/native-zfighting.mjs';
const render=readFileSync('patches/native-stages/runtime/native-render.mjs','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const ghost=Function(render.slice(render.indexOf('const NATIVE_GHOST_PROXY_RE'),render.indexOf('function nativeDisplay('))+'return isNativeGhostVisual;')();
const specs=[];
for(const [id,pair] of [['brinewater',[323,13,376,269]],['lemuria',[21,15,15,150]],['robo',[169,8,251,1]]]){
 const path='native-prebuilt/'+id+'/';
 const {manifest:m,arrays}=JSON.parse(readFileSync(path+'stage.json'));
 const read=(name,ctor)=>{
   const buffer=Buffer.concat(arrays[name].chunks.map(x=>{
     const data=readFileSync(path+x.file);
     assert.equal(createHash('sha256').update(data).digest('hex'),x.sha256,path+x.file);
     return data;
   }));
   return new ctor(buffer.buffer,buffer.byteOffset,buffer.byteLength/4);
 };
 const v=read('vertices',Float32Array),i=read('indices',Uint32Array);
 const ghosts=new Set(m.objects.filter(o=>o.active&&ghost(o,m.materials[o.material])).map(o=>o.name));
 const plan=z.prepareNativeZFightingPlan(m,v,i,null,{skipBackToBack:ghosts,skipOccluders:ghosts});
 const faces=[];
 for(let k=0;k<=2;k+=2){
  const o=m.objects[pair[k]],t=pair[k+1],ov=plan.overrideByObject.get(o.name);
  const vb=ov?.vb??v.subarray(o.vo*8),ib=ov?.ib??i.subarray(o.io);
  const row=plan.layers.get(o);
  const layer=(row?.slice(2).find(a=>a>>>8===t)??0)&255;
  const vertices=Array.from(ib.subarray(t*3,t*3+3)).flatMap(n=>Array.from(vb.subarray(n*8,n*8+8)));
  faces.push({vertices,layer});
 }
 assert.notEqual(faces[0].layer,faces[1].layer);
 specs.push({id,faces});
}
const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--enable-unsafe-swiftshader','--disable-dev-shm-usage','--use-angle=swiftshader']});
try{
 const p=await b.newPage();
 let errors=0;p.on('console',m=>{if(m.type()==='error'){errors++;console.log(m.text().slice(0,210))}});
 await p.route('http://test.local/**',r=>r.fulfill({body:r.request().url().endsWith('.js')?readFileSync('inkwave-public/vendor/three/build/'+r.request().url().split('/').at(-1)):'OK',contentType:r.request().url().endsWith('.js')?'application/javascript':'text/html'}));
 await p.goto('http://test.local/');
 const report=await p.evaluate(async({specs,render})=>{
  const T=await import('/three.module.js');
  const native=Function('THREE','consumeNativeWork','prepareNativeZFightingPlanSteps',render+';return nativeDisplay;')(T,it=>{let r;do{r=it.next()}while(!r.done);return r.value},function*(m){return{layers:new Map(m.objects.map(o=>[o,[0,3,o.layer]]).filter(([,r])=>r[2])),biasByObject:new Map(),overrideByObject:new Map(),hiddenObjects:new Set(),stats:{}}});
  const R=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true}), size=192;
  R.setSize(1359,829);R.setScissor(584,319,size,size);R.setScissorTest(true);const gl=R.getContext(),result=[];
  for(const {id,faces} of specs){
   const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1359/829,0.15,6500);
   const objects=faces.map((f,i)=>({name:'face'+i,material:'mat'+i,active:true,vo:i*3,io:i*3,ic:3,vc:3,layer:f.layer}));
   const data={manifest:{objects,materials:{mat0:{},mat1:{}},bounds:{minX:-80,minZ:-80,maxX:80,maxZ:80},geometry:{bakedDedup:true}},vertices:new Float32Array(faces.flatMap(f=>f.vertices)),indices:new Uint32Array([0,1,2,0,1,2])};
   const d=native(data,new Map(),'high',{prebuilt:true});scene.add(d.group);
   const [a,b]=d.group.children;
   a.material.emissive.set(0xff0000);b.material.emissive.set(0x00ff00);
   const target=new T.Vector3();
   target.fromArray({brinewater:[-40.6497,16.5,-62.9082],lemuria:[22.7561,9.75,-39.8277],robo:[-16.7675,-1.5,25.7062]}[id]);
   const draw=(order)=>{
    a.renderOrder=order;b.renderOrder=1-order;R.render(scene,camera);
    const out=new Uint8Array(size*size*4);gl.readPixels(584,319,size,size,gl.RGBA,gl.UNSIGNED_BYTE,out);return out;
   };
   const row={id,wrong:0,stable:0,bits:gl.getParameter(gl.DEPTH_BITS),layers:faces.map(f=>f.layer),before:0,after:0,views:12,covered:0};
   for(let k=0;k<12;k++){
    const t=k*Math.PI/6;camera.position.copy(target).add(new T.Vector3(4*Math.cos(t),0.65+(k%4)*1.5,4*Math.sin(t)));camera.lookAt(target);
    for(const key of ['before','after']){
     const attrs=d.group.children.map(m=>m.geometry.attributes.nativeFaceLayer);
     if(key==='before')for(const m of [a,b])m.geometry.deleteAttribute('nativeFaceLayer');
     const u=draw(0),v=draw(1);
     if(key==='after'){a.visible=false;const bu=draw(0);a.visible=true;b.visible=false;const au=draw(0);b.visible=true;
     for(let i=0;i<u.length;i+=4)if(au[i]&&bu[i+1]){if(u[i+(faces[0].layer?0:1)])row.wrong++;else row.stable++;}}
     for(let i=0;i<u.length;i+=4){if(u[i]!==v[i]||u[i+1]!==v[i+1])row[key]++;if(key==='after'&&(u[i]||u[i+1]))row.covered++;}
     attrs.forEach((attr,i)=>{if(attr)d.group.children[i].geometry.setAttribute('nativeFaceLayer',attr)});
    }
   }
   result.push(row);d.dispose();
  }
  R.dispose();return result;
 },{render,specs});
 console.log(report);assert.equal(errors,0);assert(report.every(r=>r.stable>0 && r.after===0 && r.wrong===0));
}finally{await b.close()}
