#!/usr/bin/env node
// GPU-waste inventory for INKWAVE builds (A/B by running the same arguments on
// two separately built sites). Per stage × quality × device profile it records:
//   - per-pass render submissions (renderer.render calls, draw calls, vertices,
//     triangles, render target size/samples/format, full-screen pixel writes),
//   - WebGL command counters for one ordinary frame (draws, program switches,
//     uniform/texture/buffer uploads, clears, FBO binds, blits, readbacks),
//   - an allocation-tracked VRAM estimate (textures, renderbuffers, buffers),
//   - SwiftShader wall time of render-only frames and full production frames,
//     each followed by GPU completion (gl.finish + 1px readback).
// SwiftShader executes "GPU" work on the CPU. Its completion time is a measured
// software-raster cost, NOT physical iPad/Android GPU time. Use it only as a
// same-machine A/B proxy and keep it apart from device measurements.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {resolveGpuEvidenceAsset,resumeGpuEvidence} from './lib/inkwave-gpu-evidence.mjs';

const option=(name,fallback)=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1];};
const site=fs.realpathSync(option('--site','_site'));
const out=path.resolve(option('--out','.browser-evidence/gpu-waste'));
const device=option('--device','desktop');
const qualities=option('--qualities','low,medium,high,ultra').split(',').filter(Boolean);
const frames=Number(option('--frames','12'));
const setupFrames=Number(option('--setup-frames','420'));
const passProfileFrames=Number(option('--pass-frames','2'));
const label=option('--label',path.basename(site));
const views=option('--views','spawn,mid').split(',').filter(Boolean);
assert.ok(['desktop','ipad','android'].includes(device),'device must be desktop|ipad|android');
assert.ok(Number.isSafeInteger(frames)&&frames>=2&&frames<=120);
assert.ok(!['/tmp','/var/tmp','/dev/shm'].some(p=>out===p||out.startsWith(p+'/')),'use a persistent evidence directory');
const build=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json'),'utf8'));
const hash=b=>createHash('sha256').update(b).digest('hex');
const nativeIds=fs.readdirSync(path.join(site,'native-prebuilt')).filter(n=>fs.existsSync(path.join(site,'native-prebuilt',n,'stage.json'))).sort();
const legacyIds=['tidewater','kelpline','halyard','cargo'];
const stageArg=option('--stages','all');
const stages=stageArg==='all'?[...legacyIds,'range',...nativeIds]:stageArg==='native'?nativeIds:stageArg==='legacy'?[...legacyIds,'range']:stageArg.split(',');
fs.mkdirSync(out,{recursive:true});
assert.match(build.contentHash||'',/^[a-f0-9]{64}$/,'missing build content hash');
const resultFile=path.join(out,`${label}-${device}.json`);
const redo=process.argv.includes('--redo'),screenshot=process.argv.includes('--screenshot');
const conditions={contentHash:build.contentHash,device,frames,setupFrames,passProfileFrames,views,screenshot};
const previousResult=resumeGpuEvidence(resultFile,conditions,redo);
const browserTemp=path.resolve('.ci-scratch/gw');fs.mkdirSync(browserTemp,{recursive:true});
for(const name of ['TMPDIR','TMP','TEMP'])process.env[name]=browserTemp;
const {chromium}=await import('playwright');
const mime={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.ktx2':'image/ktx2'};
const server=http.createServer((req,res)=>{
  try{
    const file=resolveGpuEvidenceAsset(site,req.url);
    res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profiles={
  desktop:{viewport:{width:960,height:540}},
  ipad:{viewport:{width:1024,height:768},deviceScaleFactor:2,isMobile:true,hasTouch:true,
    userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'},
  android:{viewport:{width:915,height:412},deviceScaleFactor:2.625,isMobile:true,hasTouch:true,
    userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'},
};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/opt/pw-browsers/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const result=previousResult||{schema:1,label,device,contentHash:build.contentHash,revision:build.build.revision,conditions,
  environment:{cpu:os.cpus()[0]?.model,cores:os.cpus().length,node:process.version,browser:browser.version(),renderer:'SwiftShader (software)'},
  measurement:'SwiftShader software raster on CPU. drainMs/totalMs are measured software-GPU completion times on this machine, not physical device GPU time.',runs:{}};
const save=()=>{fs.writeFileSync(resultFile+'.pending',JSON.stringify(result,null,1)+'\n');fs.renameSync(resultFile+'.pending',resultFile);};

// Installed before any page script: WebGL counters and allocation tracking.
function instrument(){
  const W=window.__gpuw={on:false,c:null,vram:{tex:0,rb:0,buf:0,texCount:0,rbCount:0,bufCount:0},fb:new WeakMap()};
  const P=WebGL2RenderingContext.prototype;
  const texBytes=new WeakMap(),rbBytes=new WeakMap(),bufBytes=new WeakMap();
  const bound={unit:0,tex:new Map(),rb:null,buf:new Map()};
  const bpp=(gl,ifmt,fmt,type)=>{
    const m={[gl.RGBA8]:4,[gl.SRGB8_ALPHA8]:4,[gl.RGB8]:4,[gl.RGBA16F]:8,[gl.RGB16F]:8,[gl.R11F_G11F_B10F]:4,[gl.R8]:1,[gl.RG8]:2,[gl.RGBA32F]:16,[gl.RGB32F]:16,
      [gl.DEPTH24_STENCIL8]:4,[gl.DEPTH_COMPONENT24]:4,[gl.DEPTH_COMPONENT16]:2,[gl.DEPTH_COMPONENT32F]:4,[gl.DEPTH32F_STENCIL8]:8,[gl.R16F]:2,[gl.RG16F]:4,[gl.R32F]:4,[gl.RG32F]:8,
      [gl.RGB10_A2]:4,[gl.RGBA4]:2,[gl.RGB565]:2,[gl.RGB5_A1]:2,[gl.R8UI]:1,[gl.R16UI]:2,[gl.R32UI]:4,[gl.RGBA8UI]:4,[gl.STENCIL_INDEX8]:1,[gl.LUMINANCE]:1,[gl.ALPHA]:1,[gl.LUMINANCE_ALPHA]:2};
    if(m[ifmt])return m[ifmt];
    const comps={[gl.RGBA]:4,[gl.RGB]:4,[gl.RG]:2,[gl.RED]:1,[gl.DEPTH_COMPONENT]:1,[gl.DEPTH_STENCIL]:1}[fmt||ifmt]||4;
    const size={[gl.UNSIGNED_BYTE]:1,[gl.HALF_FLOAT]:2,[gl.FLOAT]:4,[gl.UNSIGNED_SHORT]:2,[gl.UNSIGNED_INT]:4,[gl.UNSIGNED_INT_24_8]:4}[type]||1;
    return comps*size;
  };
  const texTarget=(gl,t)=>t>=gl.TEXTURE_CUBE_MAP_POSITIVE_X&&t<=gl.TEXTURE_CUBE_MAP_NEGATIVE_Z?gl.TEXTURE_CUBE_MAP:t;
  const curTex=(gl,t)=>bound.tex.get(bound.unit+':'+texTarget(gl,t));
  const addTex=(tex,key,bytes)=>{if(!tex)return;let m=texBytes.get(tex);if(!m){m=new Map();texBytes.set(tex,m);W.vram.texCount++;}W.vram.tex+=bytes-(m.get(key)||0);m.set(key,bytes);};
  const cnt=(k,n=1)=>{if(W.on&&W.c)W.c[k]=(W.c[k]||0)+n;};
  const wrap=(name,fn)=>{const o=P[name];if(typeof o!=='function')return;P[name]=function(...a){fn.call(this,a);return o.apply(this,a);};};
  wrap('activeTexture',function(a){bound.unit=a[0]-this.TEXTURE0;});
  wrap('bindTexture',function(a){bound.tex.set(bound.unit+':'+a[0],a[1]);cnt('bindTexture');});
  wrap('deleteTexture',function(a){const m=texBytes.get(a[0]);if(m){for(const v of m.values())W.vram.tex-=v;W.vram.texCount--;texBytes.delete(a[0]);}});
  wrap('texStorage2D',function([t,levels,ifmt,w,h]){let b=0,ww=w,hh=h;for(let i=0;i<levels;i++){b+=ww*hh*bpp(this,ifmt);ww=Math.max(1,ww>>1);hh=Math.max(1,hh>>1);}addTex(curTex(this,t),'s',b*(t===this.TEXTURE_CUBE_MAP?6:1));});
  wrap('texStorage3D',function([t,levels,ifmt,w,h,d]){let b=0,ww=w,hh=h;for(let i=0;i<levels;i++){b+=ww*hh*d*bpp(this,ifmt);ww=Math.max(1,ww>>1);hh=Math.max(1,hh>>1);}addTex(curTex(this,t),'s',b);});
  wrap('texImage2D',function(a){const [t,level,ifmt]=a;let w,h,fmt,type;if(a.length>=8){w=a[3];h=a[4];fmt=a[6];type=a[7];}else{const s=a[5];w=s?.width||s?.videoWidth||0;h=s?.height||s?.videoHeight||0;fmt=a[3];type=a[4];}
    addTex(curTex(this,t),t+':'+level,w*h*bpp(this,ifmt,fmt,type));if(W.on)cnt('texUploadBytes',w*h*bpp(this,ifmt,fmt,type));cnt('texImage');});
  wrap('texImage3D',function(a){const [t,level,ifmt,w,h,d,,fmt,type]=a;addTex(curTex(this,t),t+':'+level,w*h*d*bpp(this,ifmt,fmt,type));cnt('texImage');});
  wrap('compressedTexImage2D',function(a){const [t,level,,w,h,,data]=a;addTex(curTex(this,t),t+':'+level,data?.byteLength||0);});
  wrap('compressedTexSubImage2D',function(a){cnt('texSub');});
  wrap('texSubImage2D',function(a){let w,h;if(a.length>=9){w=a[4];h=a[5];}else{const s=a[6];w=s?.width||0;h=s?.height||0;}cnt('texSub');cnt('texSubBytes',w*h*4);});
  wrap('copyTexSubImage2D',function(a){cnt('copyTexSub');cnt('copyTexSubPixels',a[6]*a[7]);});
  wrap('generateMipmap',function(){cnt('generateMipmap');});
  wrap('bindRenderbuffer',function(a){bound.rb=a[1];});
  wrap('deleteRenderbuffer',function(a){const v=rbBytes.get(a[0]);if(v!=null){W.vram.rb-=v;W.vram.rbCount--;rbBytes.delete(a[0]);}});
  const rbStore=(gl,samples,ifmt,w,h)=>{const rb=bound.rb;if(!rb)return;const b=w*h*bpp(gl,ifmt)*Math.max(1,samples);const old=rbBytes.get(rb);if(old==null)W.vram.rbCount++;W.vram.rb+=b-(old||0);rbBytes.set(rb,b);};
  wrap('renderbufferStorage',function([,ifmt,w,h]){rbStore(this,1,ifmt,w,h);});
  wrap('renderbufferStorageMultisample',function([,s,ifmt,w,h]){rbStore(this,s,ifmt,w,h);});
  wrap('bindBuffer',function(a){bound.buf.set(a[0],a[1]);});
  wrap('deleteBuffer',function(a){const v=bufBytes.get(a[0]);if(v!=null){W.vram.buf-=v;W.vram.bufCount--;bufBytes.delete(a[0]);}});
  wrap('bufferData',function([t,d]){const b=typeof d==='number'?d:(d?.byteLength||0);const buf=bound.buf.get(t);if(buf){const old=bufBytes.get(buf);if(old==null)W.vram.bufCount++;W.vram.buf+=b-(old||0);bufBytes.set(buf,b);}cnt('bufferData');cnt('bufferUploadBytes',b);});
  wrap('bufferSubData',function(a){const d=a[2];const n=a.length>=5&&a[4]?a[4]*(d?.BYTES_PER_ELEMENT||1):(d?.byteLength||0);cnt('bufferSubData');cnt('bufferUploadBytes',n);});
  const vp={w:0,h:0};
  wrap('viewport',function(a){vp.w=a[2];vp.h=a[3];});
  const draw=(n,inst=1)=>{if(!W.on||!W.c)return;W.c.draws=(W.c.draws||0)+1;W.c.vertices=(W.c.vertices||0)+n*inst;if(inst>1){W.c.instancedDraws=(W.c.instancedDraws||0)+1;W.c.instances=(W.c.instances||0)+inst;}
    W.c.viewportPixelsPerDraw=(W.c.viewportPixelsPerDraw||0)+vp.w*vp.h;};
  wrap('drawArrays',function(a){draw(a[2]);});
  wrap('drawElements',function(a){draw(a[1]);});
  wrap('drawRangeElements',function(a){draw(a[3]);});
  wrap('drawArraysInstanced',function(a){draw(a[2],a[3]);});
  wrap('drawElementsInstanced',function(a){draw(a[1],a[4]);});
  wrap('clear',function(a){cnt('clears');cnt('clearPixels',vp.w*vp.h);});
  wrap('bindFramebuffer',function(){cnt('bindFramebuffer');});
  wrap('blitFramebuffer',function(a){cnt('blits');cnt('blitPixels',Math.abs((a[6]-a[4])*(a[7]-a[5])));});
  wrap('invalidateFramebuffer',function(){cnt('invalidate');});
  wrap('readPixels',function(){cnt('readPixels');});
  wrap('useProgram',function(){cnt('useProgram');});
  wrap('linkProgram',function(){W.linkedPrograms=(W.linkedPrograms||0)+1;});
  for(const n of Object.getOwnPropertyNames(P))if(/^uniform(Matrix)?[1234]/.test(n))wrap(n,function(){cnt('uniformCalls');});
  wrap('bindVertexArray',function(){cnt('bindVAO');});
  wrap('enable',function(){cnt('stateToggles');});wrap('disable',function(){cnt('stateToggles');});
  wrap('blendFunc',function(){cnt('blendState');});wrap('blendFuncSeparate',function(){cnt('blendState');});
  wrap('depthMask',function(){cnt('depthState');});wrap('depthFunc',function(){cnt('depthState');});
}

for(const stage of stages){
  for(const quality of qualities){
    const key=`${stage}|${quality}`;
    if(result.runs[key]?.status==='passed'&&!redo)continue;
    const run={stage,quality,device,status:'running',errors:[]};result.runs[key]=run;save();
    const context=await browser.newContext(profiles[device]);
    const page=await context.newPage();page.setDefaultTimeout(600000);
    page.on('pageerror',e=>{run.errors.push(String(e.message).slice(0,300));});
    page.on('console',m=>{if(m.type()==='error'&&/WebGLProgram|GL_INVALID|VALIDATE_STATUS|shader error/i.test(m.text()))run.errors.push(m.text().slice(0,300));});
    try{
      await page.addInitScript(instrument);
      await page.addInitScript(({quality,device})=>{
        if(device==='ipad'){Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5});Object.defineProperty(navigator,'deviceMemory',{get:()=>undefined});}
        if(device==='android')Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5});
        localStorage.setItem('inkwave.settings',JSON.stringify({quality,shadows:true,bloom:true,minimap:true,master:0,music:0,sfx:0,frameRate:60}));
        let seed=24680;window.gwSeed=step=>{seed=(24680+Math.imul(step,2654435761))>>>0;};
        Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
      },{quality,device});
      const t0=Date.now();
      await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>window.__G?.game?.menus&&__G.mode!=='boot'||document.querySelector('#boot-error')?.textContent,null,{timeout:600000});
      run.setup=await page.evaluate(async({stage,setupFrames})=>{
        const G=__G,g=G.game;g.debug.freeze();g._skipRender=true;g.menus.wipe?.cancel?.();
        const proto=Object.getPrototypeOf(G.match||{});
        if(proto?.setup&&!proto._gwSeeded){const setup=proto.setup;proto.setup=function(...a){gwSeed(0);return setup.apply(this,a);};proto._gwSeeded=true;}
        if(G.audio){let s=12345;G.audio.rng=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};}
        if(stage==='range')await g.startRange();else await g.startMatch({mapId:stage,mode:'turf',difficulty:'normal',duration:180});
        G.time=0;if(g.rig){g.rig.time=0;g.rig.shakeSeed=37.5;}if(G.paint)G.paint.clock=0;g.s3Clock?.reset();
        const pads=G.level?.spawnPads||[];
        if(pads.length>=2){g.rig.yaw=Math.atan2(pads[1].x-pads[0].x,pads[1].z-pads[0].z);g.rig.pitch=.2;}
        const intro=(G.match.turfIntroFrames??253);
        const fireAt=intro+40;
        const total=Math.max(setupFrames,intro+fireAt-intro+220);
        for(let i=0;i<total;i++){
          if(i===fireAt){g.debug.key('KeyW',true);g.debug.fire(true);}
          if(i===fireAt+150){g.debug.key('KeyW',false);}
          gwSeed(i);g._frame(1/60);
        }
        g.debug.freezeBots();
        g._skipRender=false;g.R.setDynamicScale?.(1);
        window.gwStep=total;
        const gl=G.renderer.getContext();
        return{state:G.match.state,native:!!G.level?.native,actors:G.actors.length,mobile:g.mobile,q:g.R.q,dynScale:g.R.dynScale,
          drawingBuffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],canvasCss:[G.renderer.domElement.clientWidth,G.renderer.domElement.clientHeight],
          paintSize:G.paint?.size,shadowMapSize:g.sun?.shadow?.mapSize?.x??null,
          passes:(g.R.composer?.passes||[]).map(p=>({name:p.constructor?.name,enabled:p.enabled!==false}))};
      },{stage,setupFrames});
      run.loadMs=Date.now()-t0;
      for(const view of views){
        const row=await page.evaluate(async({frames,passProfileFrames,view})=>{
          const G=__G,g=G.game,r=G.renderer,gl=r.getContext(),W=__gpuw;
          // gl.finish() does not wait in Chrome. Read 1px from a private RGBA8 FBO:
          // in-order execution makes that readback wait for every prior command,
          // whatever target (float/MSAA) the renderer currently has bound.
          const px=new Uint8Array(4);
          if(!window.gwSyncFbo){const f=gl.createFramebuffer(),t=gl.createTexture(),pd=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),pr=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),pt=gl.getParameter(gl.TEXTURE_BINDING_2D),pu=gl.getParameter(gl.ACTIVE_TEXTURE);
            gl.activeTexture(gl.TEXTURE0);const p0=gl.getParameter(gl.TEXTURE_BINDING_2D);gl.bindTexture(gl.TEXTURE_2D,t);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,1,1);gl.bindTexture(gl.TEXTURE_2D,p0);gl.activeTexture(pu);
            gl.bindFramebuffer(gl.FRAMEBUFFER,f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,pd);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,pr);window.gwSyncFbo=f;}
          const complete=()=>{const wasOn=W.on;W.on=false;const pr=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),pb=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);if(pb)gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,window.gwSyncFbo);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,pr);if(pb)gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pb);W.on=wasOn;};
          // camera view: 'spawn' keeps the post-setup follow camera; 'mid' turns 90° (side lanes, more geometry)
          if(view==='mid'&&g.rig){g.rig.yaw+=Math.PI/2;}
          // settle camera for the view without advancing simulation time
          g._skipRender=true;for(let i=0;i<2;i++){gwSeed(gwStep++);g._frame(1/60);}g._skipRender=false;
          const touchHalf=!!g.mobile?.touch||(g.R.q?.shadowSize<=1024);
          const passRows=[];
          const label=(scene,target)=>{
            if(scene===G.scene)return 'world';
            if(G.paint&&scene===G.paint.scene)return 'paint-atlas';
            const nd=g.levelMat?.userData?.nativePaintDetail;if(nd&&scene===nd.scene)return 'paint-detail';
            if(scene===g.showcase?.scene)return 'showcase';
            return (W.curPass?'post:'+W.curPass:'')+(scene?.isMesh?':fsq':':'+(scene?.name||scene?.type||'scene'));
          };
          const tgt=t=>t?{w:t.width,h:t.height,s:t.samples||0,fmt:t.texture?.format,type:t.texture?.type,depth:!!t.depthBuffer,stencil:!!t.stencilBuffer,name:t.texture?.name||''}:'screen';
          // ---- one inventory frame (ordinary _frame; counters only, no sync)
          const origRender=r.render;let depth=0,frameCounters=null;const inv=[];
          const passes=g.R.composer?.passes||[];const savedPassRender=passes.map(p=>p.render);
          passes.forEach((p,i)=>{const o=p.render;p.render=function(...a){const prev=W.curPass;W.curPass=(p.constructor?.name||'Pass')+(p.enabled===false?'(off)':'');try{return o.apply(this,a);}finally{W.curPass=prev;}};});
          r.render=function(scene,camera){
            if(depth++>0){try{return origRender.call(this,scene,camera);}finally{depth--;}}
            const before={...W.c},tb=r.info.render.triangles,cb=r.info.render.calls;
            const target=r.getRenderTarget();
            try{return origRender.call(this,scene,camera);}finally{depth--;
              const d={};for(const k in W.c)d[k]=(W.c[k]||0)-(before[k]||0);
              inv.push({pass:label(scene,target),target:tgt(target),override:!!scene?.overrideMaterial,draws:d.draws||0,vertices:d.vertices||0,clears:d.clears||0,useProgram:d.useProgram||0,
                tris:r.info.render.triangles-tb,calls:r.info.render.calls-cb,fullscreenPixels:scene?.isMesh?(target?target.width*target.height:gl.drawingBufferWidth*gl.drawingBufferHeight):0});
            }
          };
          const smr=r.shadowMap.render;let shadowDraws=0,shadowRenders=0;
          r.shadowMap.render=function(...a){const b=W.c.draws||0;shadowRenders++;try{return smr.apply(this,a);}finally{shadowDraws+=(W.c.draws||0)-b;}};
          W.c={};W.on=true;r.info.reset();
          try{gwSeed(gwStep++);G.renderer.shadowMap.needsUpdate=true;g._frame(1/60);}finally{W.on=false;r.render=origRender;r.shadowMap.render=smr;passes.forEach((p,i)=>{p.render=savedPassRender[i];});}
          frameCounters={...W.c};const info={calls:r.info.render.calls,triangles:r.info.render.triangles,points:r.info.render.points,lines:r.info.render.lines,programs:r.info.programs?.length,geometries:r.info.memory.geometries,textures:r.info.memory.textures};
          complete();
          // ---- per-pass SwiftShader cost (diagnostic: syncs around each pass; not used for totals)
          const passCost={};
          if(passProfileFrames>0){
            const t=(k,ms)=>{(passCost[k]??=[]).push(ms);};
            passes.forEach((p,i)=>{const o=savedPassRender[i];p.render=function(...a){complete();const s=performance.now();try{return o.apply(this,a);}finally{complete();t('pass:'+(p.constructor?.name||'Pass'),performance.now()-s);}};});
            let dd=0;
            r.render=function(scene,camera){
              if(dd++>0||W.curPassTiming){try{return origRender.call(this,scene,camera);}finally{dd--;}}
              const k=label(scene,r.getRenderTarget());complete();const s=performance.now();
              try{return origRender.call(this,scene,camera);}finally{dd--;complete();t('render:'+k,performance.now()-s);}
            };
            r.shadowMap.render=function(...a){complete();const s=performance.now();try{return smr.apply(this,a);}finally{complete();t('shadowMap',performance.now()-s);}};
            try{for(let i=0;i<passProfileFrames;i++){gwSeed(gwStep++);G.renderer.shadowMap.needsUpdate=true;g._frame(1/60);}}
            finally{r.render=origRender;r.shadowMap.render=smr;passes.forEach((p,i)=>{p.render=savedPassRender[i];});}
            for(const k in passCost){const v=passCost[k].sort((a,b)=>a-b);passCost[k]={n:v.length,medianMs:v[v.length>>1],sumMs:v.reduce((a,b)=>a+b,0)/passProfileFrames};}
          }
          // ---- visibility/category probe (render-only, not timed): per world draw
          // ANY_SAMPLES_PASSED_CONSERVATIVE. Zero-sample draws were submitted but
          // contributed no visible fragment (outside view after clip, or occluded).
          const vis=await (async()=>{
            const rbd=r.renderBufferDirect;const rows=[];let inShadow=false,cur=null;
            const cat=o=>{let p=o;const n=[];for(let i=0;p&&i<7;i++){n.push(p.name||p.type);p=p.parent;}const s=n.join('<');
              if(/native-source-display/.test(s))return 'native-display';if(/native-game-ink/.test(n[0]))return 'native-ink';if(/native-ink-stencil/.test(n[0]))return 'native-ink-stencil';
              if(/kid:|INKWAVE local model|Har_|octoling|INKWAVE eyes|INKWAVE face/i.test(s))return 'character';
              const e=n.indexOf('Environment');if(e>0)return 'env:'+String(n[e-1]).split(':')[0];if(/^FX/.test(n[0])||n[1]==='FX')return 'fx:'+n[0];
              if(/weapon/i.test(s))return 'weapon';if(/Terrain|level|Level/.test(s))return 'level';return 'other:'+n.slice(0,2).join('<');};
            const smr2=r.shadowMap.render;r.shadowMap.render=function(...a){inShadow=true;try{return smr2.apply(this,a);}finally{inShadow=false;}};
            const or2=r.render;r.render=function(sc,c){const pv=cur;cur=sc;try{return or2.call(this,sc,c);}finally{cur=pv;}};
            r.renderBufferDirect=function(camera,scene,geometry,material,object,group){
              const q=(!inShadow&&cur===G.scene)?gl.createQuery():null;if(q)gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE,q);
              try{return rbd.apply(this,arguments);}finally{if(q)gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
                const idx=geometry.index?geometry.index.count:(geometry.attributes.position?.count||0);
                let n=group?group.count:Math.min(idx,geometry.drawRange.count);
                const inst=object.isInstancedMesh?object.count:(geometry.isInstancedBufferGeometry?(geometry.instanceCount??1):1);
                rows.push({q,shadow:inShadow,world:cur===G.scene,cat:cat(object),verts:n*inst,transparent:!!material.transparent,blend:material.blending,discard:material.alphaTest>0});}
            };
            try{G.renderer.shadowMap.needsUpdate=true;g.R.render();}finally{r.renderBufferDirect=rbd;r.shadowMap.render=smr2;r.render=or2;}
            for(let k=0;k<300&&rows.some(x=>x.q&&!gl.getQueryParameter(x.q,gl.QUERY_RESULT_AVAILABLE));k++)await new Promise(res=>setTimeout(res,10));
            const agg={};let hiddenDraws=0,hiddenVerts=0,worldDraws=0,worldVerts=0,shadowDraws=0,shadowVerts=0,transparentDraws=0;
            for(const x of rows){let hidden=false;if(x.q){hidden=!gl.getQueryParameter(x.q,gl.QUERY_RESULT);gl.deleteQuery(x.q);}
              const k=(x.shadow?'shadow:':x.world?'':'aux:')+x.cat;const a=agg[k]??={draws:0,verts:0,hiddenDraws:0,hiddenVerts:0,transparent:0};
              a.draws++;a.verts+=x.verts;if(hidden){a.hiddenDraws++;a.hiddenVerts+=x.verts;hiddenDraws++;hiddenVerts+=x.verts;}if(x.transparent)a.transparent++;
              if(x.shadow){shadowDraws++;shadowVerts+=x.verts;}else if(x.world){worldDraws++;worldVerts+=x.verts;if(x.transparent)transparentDraws++;}}
            return{worldDraws,worldVerts,shadowDraws,shadowVerts,hiddenDraws,hiddenVerts,transparentDraws,categories:agg};
          })();
          // ---- render-only frames: no simulation advance; same shadow cadence as _frame
          const ro={submit:[],drain:[],total:[]};
          complete();
          for(let i=0;i<frames;i++){
            G.renderer.shadowMap.needsUpdate=!touchHalf||(i&1)===1;
            const s=performance.now();g.R.render();const m=performance.now();complete();const e=performance.now();
            ro.submit.push(m-s);ro.drain.push(e-m);ro.total.push(e-s);
          }
          // ---- full production frames (simulation + all passes), each completed
          const ff={total:[]};const trace=[];
          complete();
          for(let i=0;i<frames;i++){gwSeed(gwStep++);const s=performance.now();g._frame(1/60);complete();ff.total.push(performance.now()-s);
            trace.push(G.actors.map(a=>[+a.pos.x.toFixed(5),+a.pos.y.toFixed(5),+a.pos.z.toFixed(5),a.hp,+(+a.ink).toFixed(4),a.alive]));}
          const med=v=>{const s=[...v].sort((a,b)=>a-b);return s[s.length>>1];};
          const mean=v=>v.reduce((a,b)=>a+b,0)/v.length;
          return{view,info,counters:frameCounters,visibility:vis,shadow:{renders:shadowRenders,draws:shadowDraws},inventory:inv,passCost,
            renderOnly:{submitMedianMs:med(ro.submit),drainMedianMs:med(ro.drain),totalMedianMs:med(ro.total),totalMeanMs:mean(ro.total),samples:ro.total},
            fullFrame:{totalMedianMs:med(ff.total),totalMeanMs:mean(ff.total),samples:ff.total},
            vram:{...W.vram},linkedPrograms:W.linkedPrograms||0,glError:gl.getError(),
            paint:G.paint?{coverage:G.paint.coverage?.(),counts:G.paint.counts?[...G.paint.counts]:null}:null,
            traceText:JSON.stringify(trace),drawingBuffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],dynScale:g.R.dynScale};
        },{frames,passProfileFrames,view});
        row.traceSha256=hash(row.traceText);delete row.traceText;
        (run.views??={})[view]=row;save();
        console.log(`${label} ${device} ${stage} ${quality} ${view}: draws=${row.counters.draws} hidden=${row.visibility.hiddenDraws}/${row.visibility.worldDraws} verts=${row.visibility.worldVerts}+${row.visibility.shadowVerts}s tris=${row.info.triangles} ro=${row.renderOnly.totalMedianMs.toFixed(1)}ms ff=${row.fullFrame.totalMedianMs.toFixed(1)}ms vram=${((row.vram.tex+row.vram.rb+row.vram.buf)/1048576).toFixed(1)}MiB`);
      }
      if(screenshot)await page.screenshot({path:path.join(out,`${label}-${device}-${stage}-${quality}.png`)});
      run.status=run.errors.length?'errors':'passed';
    }catch(error){run.status='failed';run.error=String(error.stack||error).slice(0,2000);console.log(`${label} ${device} ${stage} ${quality}: FAILED ${String(error.message).slice(0,300)}`);}
    finally{save();await context.close();}
  }
}
await browser.close();server.close();
