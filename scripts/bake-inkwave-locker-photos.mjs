#!/usr/bin/env node
// Deterministic photographs of the project's actual display meshes.
// Requires the production build and one local Chromium; nothing fetched offsite.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chromium} from 'playwright';
import { SPECIES, BROWS, HAIR_STYLES, PRESETS } from '../inkwave-public/src/game/character-style.js';
import { PACK_HAIR_STYLES, NATIVE_PACK_HAIR_SLOTS } from '../inkwave-public/src/game/player-look-labels.js';

const arg=(n,d)=>{const i=process.argv.indexOf(n);return i<0?d:process.argv[i+1];};
const out=path.resolve(arg('--out','patches/local-quality/assets/locker-photos'));
const site=path.resolve(arg('--site','_site')), filter=arg('--sample','').split(',').filter(Boolean);
fs.mkdirSync(out,{recursive:true});
const jobs=[];
for(const pack of [false,true]) for(const species of SPECIES){
 const hair=PACK_HAIR_STYLES[species];
 const rep=hair.find(m=>m.slot===(species==='inkling'?'012':'006'));
 const base={species,hair:species==='inkling'?0:4,skin:0,brows:0,eyes:0,hat:0,outfit:0};
 const set=(st,m)=>m?{...st,hair:m.fallback,referenceHair:m.slot,referenceHairSpecies:species,referenceHairFallback:m.fallback}:st;
 const job=(key,style,kind)=>jobs.push({id:(pack?'pack':'stock')+'-'+species+'-'+key,style,kind,
   slot:pack?(style.referenceHair||NATIVE_PACK_HAIR_SLOTS[species][style.hair]):null});
 job('species',set(base,pack&&rep),'bust');
 if(pack) for(const m of hair)job('hair-'+m.slot,set(base,m),'head');
 else for(let i=0;i<HAIR_STYLES;i++)job('hair-'+i,{...base,hair:i},'head');
 for(const p of PRESETS)job('preset-'+p.id,{...p.style,species,hat:0,outfit:0},'bust');
 for(let i=0;i<BROWS.length;i++)job('brow-'+i,{...set(base,pack&&rep),brows:i},'face');
}
assert(!filter.length||filter.every(id=>jobs.some(j=>j.id===id)),'unknown sample');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.png':'image/png','.webp':'image/webp','.wasm':'application/wasm','.svg':'image/svg+xml'};
const html=`<!doctype html><meta charset="utf-8"><script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/jsm/"}}</script>
<script type="module">
import * as T from 'three';
import { Character } from '/src/game/character.js';
import { Showcase } from '/src/game/showcase.js';
import { G } from '/src/core/ctx.js';
import { DEFAULT_SETTINGS } from '/src/config.js';
import { install } from '/patches/splatoon3/runtime/install.mjs';
import { installGameModelPack } from '/local-hair/game-models.mjs';
import { resolveStyle } from '/src/game/character-style.js';
G.settings={...DEFAULT_SETTINGS,quality:'low',shadows:false}; G.env={envMap:null};
const r=new T.WebGLRenderer({alpha:true}); r.setPixelRatio(1);r.setSize(320,320);
r.outputColorSpace=T.SRGBColorSpace;r.toneMapping=T.NeutralToneMapping;r.toneMappingExposure=.94;
G.renderer=r;G.teamColors=[new T.Color('#e3a52d'),new T.Color('#7444f4')];
install(await fetch('/patches/splatoon3/profile.json').then(r=>r.json()));
const sc = new Showcase(r,Character);
window.startPack=installGameModelPack;
window.capturePhoto=async job=>{
 const col=job.style.species==='octoling'?'#7248e7':'#e4a526';
 const c=new Character({color:new T.Color(col),style:resolveStyle(job.style,0),name:'portrait',weapon:'shooter',sourceMotion:false});
 c._lockerPreview=true;c.setLod?.('hero');
 let mounted;
 if(job.slot){
  mounted=await c._localOctolingHeadReady;
  if(mounted?.slot!==job.slot||mounted.group.parent!==c.bones.head)throw Error('wrong pack mount '+job.id);
 }else if(c._localOctolingHeadReady)throw Error('stock photo must not substitute a pack');
 // Only the offline subject holds its eyes open. Keep the idle pose, gaze and live blinks unchanged.
 c._blinkTick=()=>{};
 c.setDance('menu_idle');
 const a=sc._anim();
 for(let i=0;i<26;i++){a.time=i/30;c.update(1/30,a);}
 if(c.weapon?.pivot)c.weapon.pivot.visible=false;
 if(c.weapon?.left?.pivot)c.weapon.left.pivot.visible=false;
 const materials=new Map();
 c.root.traverse(o=>{if(o.isMesh){const prior=o.onAfterRender;materials.set(o,prior);o.onAfterRender=function(...args){drawn++;return prior?.apply(this,args);};}});
 let drawn=0;
 const orig=r.render;
 r.render=function(scene,cam){
  if(scene===sc.scene&&cam===sc._pcam&&scene.children.includes(c.root)){
   if(c.face.blinkL!==0||c.face.blinkR!==0||(mounted&&mounted.readState().lid!==0))throw Error('blink during photo '+job.id);
   c.root.updateMatrixWorld(true);
   const v=(o)=>o.getWorldPosition(new T.Vector3());
   const face=c.bones.head;
   const eyeA=v(c.bones.eyeL),eyeB=v(c.bones.eyeR),side=eyeA.clone().sub(eyeB);
   const forward=new T.Vector3(side.z,0,-side.x).normalize();
   const centre=v(face), mid=eyeA.add(eyeB).multiplyScalar(.5);
   if(forward.dot(mid.clone().sub(centre))<0)forward.negate();
   const aim=new T.Vector3(centre.x,mid.y+(job.kind==='face'?.042:job.kind==='head'?.051:-.228),centre.z);
   const height=job.kind==='face'?.48:job.kind==='head'?.88:1.23;
   const d=height/(2*Math.tan(cam.fov*Math.PI/360));
   cam.position.copy(aim).addScaledVector(forward,d);cam.position.y+=.045*d;
   cam.lookAt(aim);cam.near=Math.max(.05,d-3);cam.far=d+3;cam.updateProjectionMatrix();
  }
  return orig.call(this,scene,cam);
 };
 try {
  sc._portraitPreparedCharacter=c;
  const canvas=await sc._renderPortrait({color:col,style:job.style,kind:job.kind,size:320,weapon:'shooter'});
  if(!canvas||!drawn)throw Error('exact subject not drawn '+job.id);
  return canvas.toDataURL('image/png').split(',')[1];
 }finally{r.render=orig;for(const [o,fn] of materials)o.onAfterRender=fn;}
};
</script>`;
const server=http.createServer((req,res)=>{
 const {pathname}=new URL(req.url,'http://127.0.0.1');
 if(pathname==='/__photos'){res.writeHead(200,{'content-type':mime['.html']});return res.end(html);}
 const file=path.resolve(site,'.'+decodeURIComponent(pathname));
 if(!file.startsWith(site+path.sep)||/\.(mp3|ogg|wav|m4a|opus|flac|webm|mp4)$/i.test(file)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){res.writeHead(404);return res.end();}
 res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream','cache-control':'public,max-age=3600'});fs.createReadStream(file).pipe(res);
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await chromium.launch({headless:true,executablePath:arg('--browser',undefined),args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const p=await browser.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(String(e)));
 await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await p.goto('http://127.0.0.1:'+server.address().port+'/__photos');
 await p.waitForFunction(()=>typeof capturePhoto==='function');
 let pack=false;
 for(const j of jobs.filter(j=>!filter.length||filter.includes(j.id))){
  if(j.slot&&!pack){await p.evaluate(()=>window.startPack());pack=true;}
  const b=Buffer.from(await p.evaluate(j=>window.capturePhoto(j),j),'base64');
  assert(b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
  assert.equal(b.readUInt32BE(16),320);assert.equal(b.readUInt32BE(20),320);
  const name=path.join(out,j.id+'.png');
  const compact=spawnSync('python3',[new URL('inkwave-locker-photo-sizes.py',import.meta.url).pathname,name],{input:b,encoding:'utf8'});
  assert.equal(compact.status,0,compact.stderr);assert.deepEqual(errors,[]);
  console.log(j.id,b.length);
 }
}finally{await browser.close();server.close();}
