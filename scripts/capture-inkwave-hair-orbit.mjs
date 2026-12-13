#!/usr/bin/env node
// Render the actual Character from an immutable production build. Images in the
// destination are QA outputs only. Camera rotation leaves the hairstyle at rest;
// the separate spin fixes the camera and exercises the real hair rig.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import {chromium} from 'playwright';
const [arg,out]=process.argv.slice(2);
if(!arg||!out) throw Error('usage: IW_CHROME=chrome node scripts/capture-inkwave-hair-orbit.mjs SITE OUTPUT');
const tideInk=process.env.IW_TIDE_INK ?? "#abb924";
if(!/^#[0-9a-f]{6}$/i.test(tideInk)) throw Error("IW_TIDE_INK must be a CSS #RRGGBB color");
const profileCloseup=process.env.IW_HAIR_PROFILE === "1";
const styleArg=process.env.IW_HAIR_STYLE;
if(styleArg!==undefined&&!/^[0-7]$/.test(styleArg)) throw Error("IW_HAIR_STYLE must be 0–7");
const singleStyle=styleArg===undefined ? null : Number(styleArg);
const styleInk=process.env.IW_HAIR_INK ?? tideInk;
if(!/^#[0-9a-f]{6}$/i.test(styleInk)) throw Error("IW_HAIR_INK must be a CSS #RRGGBB color");
const light=process.env.IW_HAIR_LIGHT??"standard";
const keys={standard:[2.5,4,3],side:[-4,1.2,2.1],opposite:[-4,2.4,-1.8]};
if(!Object.hasOwn(keys,light)) throw Error("IW_HAIR_LIGHT must be standard, side or opposite");
const capHat=process.env.IW_HAIR_HAT??"0";
if(!/^[0-3]$/.test(capHat)) throw Error("IW_HAIR_HAT must be 0–3");
// The default multi-style run uses its own fixed hat variants; a hat only applies to one selected style.
if(process.env.IW_HAIR_HAT!==undefined&&singleStyle===null) throw Error("IW_HAIR_HAT requires IW_HAIR_STYLE");
const variants=singleStyle===null ? [[0,0,true],[0,0,false],[0,1,false],[2,0,false],[3,0,false]]
 : [[singleStyle,Number(capHat),true],[singleStyle,Number(capHat),false]];
const root=path.resolve(arg), manifest=JSON.parse(fs.readFileSync(path.join(root,'inkwave-build.json')));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
if(hash(JSON.stringify(manifest.artifacts))!==manifest.contentHash) throw Error('invalid build manifest');
const served={};
const server=http.createServer((q,s)=>{
 try {
  const p=decodeURIComponent(new URL(q.url,'http://localhost').pathname).slice(1);
  if(!p){s.setHeader('Content-Type','text/html');s.end(`<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/jsm/"}}</script>`);return;}
  const f=path.resolve(root,p);if(!f.startsWith(root+path.sep)) throw Error('invalid path');
  const b=fs.readFileSync(f); if(manifest.artifacts[p]!==hash(b)) throw Error('unbound '+p); served[p]=manifest.artifacts[p];
  s.setHeader('Content-Type',/\.[cm]?js$/.test(f)?'text/javascript':f.endsWith('.json')?'application/json':f.endsWith('.webp')?'image/webp':f.endsWith('.png')?'image/png':'application/octet-stream');s.end(b);
 }catch(e){s.statusCode=404;s.end(String(e))}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
const size=640,errors=[],report=[];
const motion=process.env.IW_HAIR_MOTION ?? "source";
if(!["source","native"].includes(motion)) throw Error("IW_HAIR_MOTION must be source or native");
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.IW_CHROME,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:size,height:size}});
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(async({size,keyPosition})=>{
  const THREE=await import('three');
  const {install}=await import('/patches/splatoon3/runtime/install.mjs');
  const profile=await fetch('/patches/splatoon3/profile.json').then(r=>r.json());
  const {Character}=install(profile);
  const scene=new THREE.Scene();
  const key=new THREE.DirectionalLight(0xffffff,2.2);key.position.set(...keyPosition);scene.add(key,new THREE.HemisphereLight(0xecf2ff,0x667180,1.9));
  const fill=new THREE.DirectionalLight(0xffffff,1.0);fill.position.set(-1,3,-3);scene.add(fill);
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(size,size);renderer.setClearColor(0x252a34);document.body.append(renderer.domElement);
  const cam=new THREE.PerspectiveCamera(27,1,.01,30);
  const maskMaterials={
   hair:new THREE.MeshBasicMaterial({color:0xffffff}),
   other:new THREE.MeshBasicMaterial({color:0x0})
  };
  window.lab={THREE,scene,Character,renderer,cam,maskMaterials};
 },{size,keyPosition:keys[light]});
 fs.mkdirSync(out,{recursive:true});
 const angles=profileCloseup ? [0,20,45,78,90,102,135,180,225,258,270,282,315,340] : [0,20,45,90,135,155,180,205,225,270,315,340];
 for(const [hair,hat,staticPose] of variants){
  await page.evaluate(async({hair,hat,staticPose,motion,ink})=>{
   const l=window.lab,{Character,scene}=l;
   if(l.c){scene.remove(l.c.root);l.c.dispose();}
   const c=l.c=new Character({name:'Tide comparison',sourceMotion:motion==='source',color:ink,style:{hair,hat,skin:1,outfit:0,eyes:1,brows:0}});
   c.setLod('hero');
   scene.add(c.root);
   await c._sourceMotionLoader; await c.sourceMotion?.ready;
   if(!staticPose)for(let i=0;i<20;i++)c.update(1/60,{localMove:{x:0,z:0},grounded:true});
   if(!staticPose && !!c.sourceMotion?.active!==(motion==='source')) throw Error('motion path '+c.sourceMotion?.status);
   c.tank.group.visible=false;
   if(staticPose&&c.weapon?.pivot)c.weapon.pivot.visible=false;
  },{hair,hat,staticPose,motion,ink:singleStyle!==null?styleInk:hair===0?tideInk:hair===2?'#e68c31':'#506ee5'});
  for(const angle of singleStyle!==null||hair===0&&hat===0?angles:[0,90,180]){
   const checkCrest=singleStyle===5&&hat===0&&[0,20,340].includes(angle);
   const rearDistance=Math.abs((angle%360+360)%360-180);
   const checkKnot=singleStyle===6&&hat===0&&rearDistance<=55;
   const metrics=await page.evaluate(({angle,size,checkCrest,checkKnot})=>{
    const {c,cam,scene,renderer,THREE}=window.lab;
    const a=angle*Math.PI/180, y=1.16,r=3.5;
    cam.position.set(Math.sin(a)*r,y+.06,Math.cos(a)*r);cam.lookAt(0,y,0);renderer.render(scene,cam);
    const bones={};
    for(const [k,b] of Object.entries(c.bones))if(/head|neck|ear|upperArm|lowerArm|arm[LR]|fore[LR]|pelvis|spine/i.test(k)){
     const v=b.getWorldPosition(new THREE.Vector3()).project(cam);
     bones[k]=[(1+v.x)*size/2,(1-v.y)*size/2];
    }
    const metrics={calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,bones};
    if(checkCrest||checkKnot){
     // Exact clear-color islands inside the hair region are see-through holes.
     // Do not count legitimate negative space touching the surrounding scene.
     // Keep the rear nape gate separate from the Crest forehead gate.
     const check=document.createElement('canvas');check.width=check.height=size;
     const ctx=check.getContext('2d',{willReadFrequently:true});ctx.drawImage(renderer.domElement,0,0);
     const data=ctx.getImageData(0,0,size,size).data;
     const seen=new Uint8Array(size*size), queue=new Int32Array(size*size);
     let largest=0;
     const clear=i=>data[4*i]===37&&data[4*i+1]===42&&data[4*i+2]===52&&data[4*i+3]===255;
     for(let i=0;i<seen.length;i++)if(!seen[i]&&clear(i)){
      let head=0,tail=1,minX=size,minY=size,maxX=0,maxY=0;queue[0]=i;seen[i]=1;
      const add=j=>{if(!seen[j]&&clear(j)){seen[j]=1;queue[tail++]=j;}};
      while(head<tail){
       const j=queue[head++],x=j%size,y=(j/size)|0;
       if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;
       if(x>0)add(j-1);if(x<size-1)add(j+1);if(y>0)add(j-size);if(y<size-1)add(j+size);
      }
      const region=checkCrest ? [205,445,215,311] : [220,423,336,410];
      if(minX>=region[0]&&maxX<region[1]&&minY>=region[2]&&maxY<region[3])largest=Math.max(largest,tail);
     }
     metrics[checkCrest?'crestForeheadHolePixels':'knotNapeHolePixels']=largest;
     if(largest>=12)throw Error((checkCrest?'Crest forehead':'Knot nape')+' has an enclosed see-through hole: '+largest+'px at '+angle+'°');
    }
    return metrics;
   },{angle,size,checkCrest,checkKnot});
   const file=`${hair}-${hat}-${staticPose?'bind':'idle'}-${angle}.png`;
   fs.writeFileSync(path.join(out,file),Buffer.from(await page.evaluate(()=>window.lab.renderer.domElement.toDataURL('image/png').split(',')[1]),'base64'));
   if(singleStyle!==null||hair===0&&hat===0){
    const data=await page.evaluate(()=>{
     const {c,scene,cam,renderer,maskMaterials,THREE}=window.lab;
     const meshes=[];
     c.root.traverseVisible(o=>{if(o.isMesh)meshes.push([o,o.material]);});
     const clear=renderer.getClearColor(new THREE.Color()).clone();
     for(const [mesh] of meshes)mesh.material=mesh===c.meshes.hair?maskMaterials.hair:maskMaterials.other;
     renderer.setClearColor(0);
     try {
      renderer.render(scene,cam);
      return renderer.domElement.toDataURL('image/png').split(',')[1];
     } finally {
      for(const [mesh,material] of meshes)mesh.material=material;
      renderer.setClearColor(clear);
     }
    });
    fs.writeFileSync(path.join(out,file.replace(/\.png$/,'.mask.png')),Buffer.from(data,'base64'));
   }
   report.push({file,angle,hair,hat,staticPose,...metrics});
  }
 }
 const spin=[];
 for(const lod of ['hero','game','far']){
  await page.evaluate(async({lod,motion,ink,hair,hat})=>{
   const l=window.lab,{Character,scene,cam}=l;
   scene.remove(l.c.root);l.c.dispose();
   const c=l.c=new Character({name:'Tide comparison',sourceMotion:motion==='source',color:ink,style:{hair,hat,skin:1,outfit:0,eyes:1,brows:0}});
   c.setLod(lod);scene.add(c.root);
   await c._sourceMotionLoader; await c.sourceMotion?.ready;
   // Keep tank and weapon visible for the motion/occlusion probe.
   cam.position.set(0,1.22,3.5);cam.lookAt(0,1.16,0);
  },{lod,motion,ink:singleStyle===null?tideInk:styleInk,hair:singleStyle??0,hat:singleStyle===null?0:Number(capHat)});
  for(const frame of [0,20,35,45,50,65,85,120]){
   const state=await page.evaluate(({frame,motion})=>{
    const {c,scene,cam,renderer}=window.lab;
    for(let i=(window.lab.lastFrame??-1)+1;i<=frame;i++){
     const u=Math.max(0,Math.min(1,(i-15)/60));
     c.root.rotation.y=2*Math.PI*u*u*(3-2*u);
     c.update(1/60,{localMove:{x:0,z:0},grounded:true});
    }
    window.lab.lastFrame=frame;
    renderer.render(scene,cam);
    if(!!c.sourceMotion?.active!==(motion==='source')) throw Error('motion path '+c.sourceMotion?.status);
    if(!c.boneList.every(b=>[...b.position,...b.quaternion,...b.scale].every(Number.isFinite))) throw Error('nonfinite bone');
    if(renderer.getContext().getError()!==0) throw Error('unexpected WebGL error');
    return {motionPath:c.sourceMotion.status,calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,rootYaw:c.root.rotation.y};
   },{frame,motion});
   const file='spin-'+lod+'-'+frame+'.png';
   fs.writeFileSync(path.join(out,file),Buffer.from(await page.evaluate(()=>window.lab.renderer.domElement.toDataURL('image/png').split(',')[1]),'base64'));
   spin.push({file,frame,lod,...state});
  }
  await page.evaluate(()=>{window.lab.lastFrame=-1;});
 }
 fs.writeFileSync(path.join(out,'capture.json'),JSON.stringify({contentHash:manifest.contentHash,served,errors,motion,tideInk,styleInk,singleStyle,light,profileCloseup,report,spin},null,2));
 if(errors.length)throw Error(JSON.stringify(errors));
}finally{await browser?.close();server.close();}
