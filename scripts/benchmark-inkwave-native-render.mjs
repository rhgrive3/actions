#!/usr/bin/env node
// Full production-frame throughput, including GPU completion. SwiftShader
// results describe this software renderer, not physical-device/display FPS.
// Compare separate ordinary builds with the same arguments and replay hashes.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const option=(name,fallback)=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1];};
const site=fs.realpathSync(option('--site','_site'));
const out=path.resolve(option('--out','.browser-evidence/native-render'));
const stage=option('--stage','robo'),quality=option('--quality','medium');
const warmup=Number(option('--warmup','60')),frames=Number(option('--frames','30')),runs=Number(option('--runs','3'));
const setupFrames=Number(option('--setup-frames','450'));
const syncFrames=process.argv.includes('--sync-frames'),occlusionChecks=process.argv.includes('--occlusion-checks');
const imagesOnly=process.argv.includes('--images-only'),profilePasses=process.argv.includes('--profile-passes'),perfExperiment=option('--native-perf-experiment',''),integrated=process.argv.includes('--native-integrated');
const profile=option('--integrated-profile','original');
const profiles={
 original:{page:true,compact:stage==='mako',features:['framebuffer',...(stage==='mako'?[]:['cache']),...(['eeltail','robo'].includes(stage)?['occlusion']:[]),...(['bluefin','robo'].includes(stage)?['lighting']:[])]},
 'page-frame':{page:true,compact:false,features:['framebuffer']},
 'page-cache-frame':{page:true,compact:false,features:['cache','framebuffer']},
 'page-light-frame':{page:true,compact:false,features:['lighting','framebuffer']},
 'page-compact':{page:true,compact:true,features:[]},
 'page-only':{page:true,compact:false,features:[]},
 'compact-only':{page:false,compact:true,features:[]},
 'cache-only':{page:false,compact:false,features:['cache']},
 'cache-frame':{page:false,compact:false,features:['cache','framebuffer']},
 'page-cache':{page:true,compact:false,features:['cache']},
};
assert.ok(Object.hasOwn(profiles,profile),'unknown integrated profile');
assert.ok(integrated||profile==='original','profile requires integrated mode');
assert.ok(!integrated||!perfExperiment,'do not mix experiment and integration flags');
const selected=integrated?profiles[profile].features:perfExperiment?[perfExperiment]:[];
const compact=integrated&&profiles[profile].compact;
const renderOpt=option('--render-opt',integrated||perfExperiment||process.argv.includes('--native-ink-page-mask')?(compact?'on':'off'):'default');
assert.ok(['default','on','off'].includes(renderOpt),'unknown render-opt mode');
assert.ok(!compact||renderOpt!=='off','compaction profile cannot be disabled');
const pageMask=process.argv.includes('--native-ink-page-mask')||(integrated&&profiles[profile].page);
const stageProfile=option('--stage-profile',integrated||perfExperiment||pageMask?'off':'default');
assert.ok(['off','default'].includes(stageProfile));
const defaultIntegrated=integrated&&stageProfile==='default';
assert.ok(!defaultIntegrated||(stage==='robo'&&profile==='original'&&!perfExperiment),'only Robo original has a production default integrated profile');
const explicitPage=pageMask&&!defaultIntegrated,explicitFeatures=defaultIntegrated?[]:selected;
assert.ok(!compact||stage==='mako','only source-bound Mako compaction is admitted');
assert.ok(['','occlusion','lighting','cache','framebuffer'].includes(perfExperiment));
assert.ok(!imagesOnly||(!integrated&&!perfExperiment&&!pageMask),'Optimization admission requires timed active-play evidence; image-only is not supported for experimental profiles');
assert.ok([warmup,frames,runs].every(Number.isSafeInteger)&&warmup>=1&&warmup<=600&&frames>=1&&frames<=300&&runs>=1&&runs<=10);
assert.ok(Number.isSafeInteger(setupFrames)&&setupFrames>=450&&setupFrames<=1800);
assert.ok(!['/tmp','/var/tmp','/dev/shm'].some(p=>out===p||out.startsWith(p+'/')));
fs.mkdirSync(out,{recursive:true});
const browserTemp=path.resolve('.ci-scratch/n');
assert.ok(Buffer.byteLength(browserTemp)+54<108,'Browser temporary path exceeds the Unix socket budget');
fs.mkdirSync(browserTemp,{recursive:true});
for(const name of ['TMPDIR','TMP','TEMP'])process.env[name]=browserTemp;
const {chromium,webkit}=await import('playwright');
const browserName=option('--browser','chromium'),device=option('--device','desktop');
assert.ok(['chromium','webkit'].includes(browserName));assert.ok(['desktop','ipad'].includes(device));
const viewport=device==='ipad'?{width:1024,height:768}:{width:960,height:540};
const activePreroll=Number(option('--active-preroll','0'));assert.ok(Number.isSafeInteger(activePreroll)&&activePreroll>=0&&activePreroll<=600);
const hash=b=>createHash('sha256').update(b).digest('hex');
const build=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json')));
assert.equal(hash(JSON.stringify(build.artifacts)),build.contentHash);
for(const [file,digest] of Object.entries(build.artifacts))assert.equal(hash(fs.readFileSync(path.join(site,file))),digest,file);
const mime={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{
  try{
    const rel=decodeURIComponent(new URL(req.url,'http://local').pathname);
    const file=path.resolve(site,'.'+(rel==='/'?'/index.html':rel));
    if(!file.startsWith(site+'/')||!fs.statSync(file).isFile())throw Error('Missing');
    res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const result={schema:1,status:'running',stage,quality,setupFrames,warmup,frames,runs,contentHash:build.contentHash,
  syncFrames,occlusionChecks,imagesOnly,activePreroll,pageMask,perfExperiment:integrated?'integrated':perfExperiment,selected,compact,renderOpt,stageProfile,integratedProfile:integrated?profile:null,
  sourceInputHash:hash(JSON.stringify(build.files)),revision:build.build.revision,
  environment:{cpu:os.cpus()[0]?.model,node:process.version,viewport:[viewport.width,viewport.height],browser:browserName,device,renderer:browserName==='chromium'?'SwiftShader':'WebKit GL'},windows:[],errors:[],
  measurement:'Fixed 60 Hz production simulation plus all ordinary render passes; wall time includes GPU completion. Not a physical-device or presentation-latency measurement.'};
const save=()=>{const file=path.join(out,'result.json');fs.writeFileSync(file+'.pending',JSON.stringify(result,null,2)+'\n');fs.renameSync(file+'.pending',file);};
save();
if(imagesOnly)result.measurement='Image-only fixed replay. Post-setup simulation skips drawing; snapshots are rendered separately. No FPS measurement.';
const browser=await (browserName==='webkit'?webkit.launch({headless:true}):chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,
  args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']}));
result.environment.browserVersion=browser.version();
try{
  const page=await browser.newPage({viewport,...(device==='ipad'?{deviceScaleFactor:2,isMobile:true,hasTouch:true,
    userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'}:{})});
  page.setDefaultTimeout(300000);
  page.on('pageerror',e=>{result.errors.push(e.message);save();});
  page.on('console',m=>{if(m.type()==='error'&&/THREE\.WebGLProgram|GL_INVALID|VALIDATE_STATUS|shader error/i.test(m.text())){result.errors.push(m.text());save();}});
  await page.addInitScript(({quality,device})=>{
    if(device==='ipad'){
      Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5});
      Object.defineProperty(navigator,'deviceMemory',{get:()=>undefined});
    }
    localStorage.setItem('inkwave.settings',JSON.stringify({quality,shadows:true,bloom:true,minimap:true,musicVolume:0,audioVolume:0}));
    let seed=24680;
    window.nativeRenderSeed=step=>{seed=(24680+Math.imul(step,2654435761))>>>0;};
    Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  },{quality,device});
  await page.goto('http://127.0.0.1:'+server.address().port+'/?map='+encodeURIComponent(stage)+(explicitPage?'&nativeInkPageMask=1':'')+(explicitFeatures.length?'&nativePerfExperiment='+encodeURIComponent(explicitFeatures.join(',')):'')+(stageProfile==='off'?'&nativeStageRenderProfile=0':'')+(renderOpt==='default'?'':'&nativeRenderOpt='+(renderOpt==='on'?'1':'0')),{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__G?.game?.menus&&__G.mode!=='boot'||document.querySelector('#boot-error')?.textContent);
  result.setup=await page.evaluate(async ({stage,setupFrames})=>{
    const G=__G,g=G.game;g.debug.freeze();g._skipRender=true;g.menus.wipe.cancel();
    const proto=Object.getPrototypeOf(G.match),setup=proto.setup;
    proto.setup=function(...a){nativeRenderSeed(0);return setup.apply(this,a);};
    if(G.audio){let s=12345;G.audio.rng=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};}
    await g.startMatch({mapId:stage,mode:'turf',difficulty:'normal',duration:180});
    G.time=0;g.rig.time=0;g.rig.shakeSeed=37.5;G.paint.clock=0;g.s3Clock?.reset();
    const [p0,p1]=G.level.spawnPads;g.rig.yaw=Math.atan2(p1.x-p0.x,p1.z-p0.z);g.rig.pitch=.2;
    // Match the same 77-frame post-intro probe after the current cinematic.
    const probeFire=(G.match.turfIntroFrames??253)+77;
    for(let i=0;i<setupFrames;i++){
      if(i===probeFire)g.debug.fire(true);if(i===probeFire+3)g.debug.fire(false);
      nativeRenderSeed(i);g._frame(1/60);
    }
    g._skipRender=false;g.R.setDynamicScale(1);window.nativeRenderFrame=setupFrames;
    const gl=G.renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info');
    window.nativeRenderPrograms=0;window.nativeRenderProgramEvents=[];const create=gl.createProgram,attach=gl.attachShader;
    gl.createProgram=function(...a){nativeRenderPrograms++;return create.apply(this,a);};
    gl.attachShader=function(program,shader){
      const source=gl.getShaderSource(shader)||'',name=source.match(/#define SHADER_NAME ([^\n]+)/)?.[1];
      nativeRenderProgramEvents.push({step:window.nativeRenderFrame,name,type:gl.getShaderParameter(shader,gl.SHADER_TYPE),defines:source.split('\n').filter(l=>/^#define (USE_|SHADOWMAP_TYPE_)/.test(l))});
      return attach.call(this,program,shader);
    };
    g.debug.key('KeyW',true);g.debug.fire(true);
    return{native:G.level.native,actors:G.actors.length,bots:G.actors.filter(a=>a.bot).length,state:G.match.state,
      device:g.mobile,paused:G.match.paused,menu:g.menus.current||null,framebuffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],coreDepth:!!g.levelMesh._coreDepth,
      nativeRenderOptimization:g.nativeWorld.metrics.nativeRenderOptimization||null,nativeStageRenderProfile:G.level.nativeRenderProfile||null,nativeInkPageMask:!!g.levelMat.userData.nativePaintDetail?.vertexPageMask,nativeDetailReadyPages:g.levelMat.userData.nativePaintDetail?.uniforms.uNativeDetailCount.value??0,textureQuality:g.nativeWorld.metrics.quality,textureLimit:g.nativeWorld.metrics.textureLimit,textureCount:g.nativeWorld.metrics.textureCount,
      idleTextureWorkersReleased:!!g.nativeWorld.display.currentTextures()._idleWorkersReleased,
      quality:g.R.q,atlas:G.paint.size,sourceSha256:G.level.manifest.sourceSha256,
      renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};
  },{stage,setupFrames});
  if(compact||renderOpt==='on')assert.ok(result.setup.nativeRenderOptimization?.compactedMeshes>0,'Mako compaction must activate');
  else if(renderOpt==='off')assert.equal(result.setup.nativeRenderOptimization,null,'unexpected geometry compaction');
  if(integrated||stageProfile==='off'||pageMask)assert.equal(result.setup.nativeInkPageMask,pageMask,'requested native ink shader must be selected');
  if(defaultIntegrated)assert.ok(result.setup.nativeStageRenderProfile?.pageMask&&selected.every(k=>result.setup.nativeStageRenderProfile[k]===true),'ordinary URL must select every admitted stage feature');
  else if(stageProfile==='off')assert.equal(result.setup.nativeStageRenderProfile,null,'baseline/explicit experiments must not inherit default stage profile');
  assert.equal(result.setup.native,true);assert.equal(result.setup.actors,8);assert.equal(result.setup.bots,7);assert.equal(result.setup.state,'playing');save();
  assert.ok(!result.setup.paused&&!result.setup.menu,'Replay must run an unobstructed active match');
  if(device==='ipad')assert.ok(result.setup.device.touch&&result.setup.device.ios&&result.setup.device.ipad,'iPad profile was not selected');
  console.log('setup '+JSON.stringify(result.setup));
  result.workersAfterSetup=page.workers().length;
  if(activePreroll)await page.evaluate(count=>{
    const g=__G.game;g._skipRender=true;
    for(let i=0;i<count;i++){nativeRenderSeed(nativeRenderFrame++);g._frame(1/60);}
    g._skipRender=false;
  },activePreroll);
  if(imagesOnly){
    result.semantic=await page.evaluate(count=>{
      const G=__G,g=G.game;g._skipRender=true;
      for(let i=0;i<count;i++){nativeRenderSeed(nativeRenderFrame++);g._frame(1/60);}
      g._skipRender=false;
      return{step:nativeRenderFrame,actors:G.actors.map(a=>({pos:a.pos.toArray(),vel:a.vel.toArray(),hp:a.hp,ink:a.ink,alive:a.alive})),
        paint:{counts:[...G.paint.counts],grid:Array.from(G.paint.grid),coverage:G.paint.coverage()}};
    },warmup+frames*runs);
    result.semantic.paint.gridSha256=hash(Uint8Array.from(result.semantic.paint.grid));delete result.semantic.paint.grid;save();
  }else{
  for(let i=0;i<warmup;i++){
    await page.evaluate(()=>{nativeRenderSeed(nativeRenderFrame++);__G.game._frame(1/60);const gl=__G.renderer.getContext();gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));});
    if(i%10===9){result.completedWarmup=i+1;save();console.log('warmup '+(i+1));}
  }
  result.nativePerfBeforeTiming=await page.evaluate(()=>({display:__G.game.nativeWorld?.display?.group?.userData?.nativePerfMetrics,inkTileSize:__G.game.levelMesh?.tileSize,inkSelection:__G.game.levelMesh?.nativeInkSelectionMetrics,lighting:__G.game.levelMat?.userData?.nativeLightingApplied,lightingBasis:__G.game.levelMat?.userData?.nativeLightingBasis,lightingLuma:__G.game.levelMat?.userData?.nativeLightingLuma,reflectionRenders:__G.env?._nativeReflectionRenderCount||0,discardCount:__G.env?._nativeReflectionDiscardCount||0,shadowColorDiscards:__G.renderer?._nativeShadowColorDiscards||0}));
  for(let run=0;run<runs;run++){
    const row=await page.evaluate(({frames,syncFrames})=>{
      const G=__G,g=G.game,gl=G.renderer.getContext(),times=[],counts=[],trace=[];
      if(g._skipRender||!g.frozen||G.actors.length!==8||g.menus.current||G.match.paused)throw Error('Full-frame replay owners changed');
      const firstStep=nativeRenderFrame,programs=nativeRenderPrograms;
      let readyPagesMax=0;
      const completionPixel=new Uint8Array(4),complete=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,completionPixel);
      complete();const start=performance.now();
      for(let i=0;i<frames;i++){
        nativeRenderSeed(nativeRenderFrame++);const t=performance.now();g._frame(1/60);if(syncFrames)complete();times.push(performance.now()-t);
        counts.push({calls:G.renderer.info.render.calls,triangles:G.renderer.info.render.triangles});
        readyPagesMax=Math.max(readyPagesMax,g.levelMat.userData.nativePaintDetail?.uniforms.uNativeDetailCount.value??0);
        trace.push(G.actors.map(a=>[a.pos.x,a.pos.y,a.pos.z,a.vel.x,a.vel.y,a.vel.z,a.hp,a.ink,a.alive]));
      }
      const submit=performance.now();complete();const end=performance.now();
      return{firstStep,frames,elapsedMs:end-start,submitMs:submit-start,completionMs:end-submit,fps:frames*1000/(end-start),
        newPrograms:nativeRenderPrograms-programs,times,counts,trace,readyPagesMax,
        actors:G.actors.map(a=>({weapon:a.weaponId,pos:a.pos.toArray(),hp:a.hp,ink:a.ink,alive:a.alive})),
        paint:{counts:[...G.paint.counts],grid:Array.from(G.paint.grid),coverage:G.paint.coverage()},
        quality:g.R.q,scale:g.R.dynScale,glError:gl.getError(),state:G.match.state,completionPixel:Array.from(completionPixel),
        stencilMask:{present:!!g.levelMesh._stencilMask,visible:g.levelMesh._stencilMask?.material.visible??false},
        coreDepth:{present:!!g.levelMesh._coreDepth,seeOn:g.levelMat.userData.uniforms.uSeeOn.value},
        targets:[g.R.composer.renderTarget1,g.R.composer.renderTarget2].map(t=>({samples:t.samples,depth:t.depthBuffer,stencil:t.stencilBuffer,width:t.width,height:t.height,type:t.texture.type}))};
    },{frames,syncFrames});
    row.traceSha256=hash(JSON.stringify(row.trace));delete row.trace;
    row.paint.gridSha256=hash(Uint8Array.from(row.paint.grid));delete row.paint.grid;
    result.windows.push({run,...row});save();console.log('window '+JSON.stringify({run,fps:row.fps,newPrograms:row.newPrograms,trace:row.traceSha256,grid:row.paint.gridSha256}));
    assert.equal(row.glError,0);assert.equal(row.scale,1);assert.equal(row.state,'playing');assert.deepEqual(row.quality,result.setup.quality);
  }
  result.nativePerfAfterTiming=await page.evaluate(()=>({display:__G.game.nativeWorld?.display?.group?.userData?.nativePerfMetrics,inkTileSize:__G.game.levelMesh?.tileSize,inkSelection:__G.game.levelMesh?.nativeInkSelectionMetrics,lighting:__G.game.levelMat?.userData?.nativeLightingApplied,lightingBasis:__G.game.levelMat?.userData?.nativeLightingBasis,lightingLuma:__G.game.levelMat?.userData?.nativeLightingLuma,reflectionRenders:__G.env?._nativeReflectionRenderCount||0,discardCount:__G.env?._nativeReflectionDiscardCount||0,shadowColorDiscards:__G.renderer?._nativeShadowColorDiscards||0}));
  result.programEvents=await page.evaluate(()=>nativeRenderProgramEvents);
  if(pageMask)assert.ok(result.windows.some(w=>w.readyPagesMax>0),'candidate must measure active fine ink pages');
  assert.ok(result.windows.every(w=>w.newPrograms===0),'Measured window created cold shaders; increase the common warmup');
  if(syncFrames){
    const sorted=result.windows.flatMap(w=>w.times).sort((a,b)=>a-b),q=p=>sorted[Math.min(sorted.length-1,Math.ceil(p*sorted.length)-1)];
    result.completedFrameMs={samples:sorted.length,p50:q(.5),p95:q(.95),p99:q(.99),max:sorted.at(-1)};
  }
  }
  // Frozen image comparisons are separate from timed windows. Re-render the
  // water reflection for each camera; no simulation advances between views.
  const views=[['forward',0],['left',Math.PI/2],['back',Math.PI],['right',-Math.PI/2]];
  if(occlusionChecks)views.push(['feet-lowered',0,-3,1],['feet-raised',0,3,1],['window-off',0,0,0]);
  result.imageViews=views.map(v=>v[0]);
  for(const [label,turn,feetOffset=0,seeOn] of views){
    const png=await page.evaluate(({turn,feetOffset,seeOn})=>{
      const G=__G,g=G.game,c=G.camera;
      window.nativeRenderCamera??={q:c.quaternion.clone(),feet:G.match.local.pos.y,see:g.levelMat.userData.uniforms.uSeeOn.value};c.quaternion.copy(nativeRenderCamera.q);
      G.match.local.pos.y=nativeRenderCamera.feet+feetOffset;g.levelMat.userData.uniforms.uSeeOn.value=seeOn??nativeRenderCamera.see;
      c.rotateY(turn);c.updateMatrixWorld();if(G.env)G.env._reflFrame=-1;
      g.R.render();const gl=G.renderer.getContext();gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
      const error=gl.getError();if(error)throw Error('Image render GL error '+error);return G.renderer.domElement.toDataURL();
    },{turn,feetOffset,seeOn});
    fs.writeFileSync(path.join(out,label+'.png'),Buffer.from(png.split(',')[1],'base64'));
  }
  // Exercise the actual detail decorator on an independent WebGL2 context
  // after timed windows and frozen screenshots. Force a mismatched flat
  // plane to cover the conservative fragment fallback, not just GLSL text.
  if(pageMask){
    result.pageMaskShaderProbe=await page.evaluate(()=>{
      const detail=__G.game.levelMat.userData.nativePaintDetail;
      const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
      const gl=canvas.getContext('webgl2',{antialias:false,alpha:true,preserveDrawingBuffer:true});
      if(!gl)throw Error('page mask probe requires WebGL2');
      const saved=detail.vertexPageMask;
      const head='#version 300 es\nprecision highp float;\nprecision highp int;\n';
      const vert='uniform float flatPlane,smoothPlane; varying float vNativeDetailPlane; varying vec2 vPaintUv; varying vec3 vWPos,vWNorm; void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));vNativeDetailPlane=smoothPlane;vPaintUv=p*0.25;vWPos=vec3(p*4.0,0.0);vWNorm=vec3(0.0,0.0,1.0);gl_Position=vec4(p*2.0-1.0,0.0,1.0);}';
      const prefix='uniform sampler2D uPaint; varying vec2 vPaintUv; varying vec3 vWPos; varying vec3 vWNorm; ';
      const tail='void main(){iwPrepareNativePaint();if(iwPaintSample(iwPaintUv).a<0.015)discard;gl_FragColor=vec4(0.0);}';
      const output='void main(){iwPrepareNativePaint();gl_FragColor=vec4(iwDetailActive?1.0:0.0,iwPaintUv.x,iwPaintDx.x*10.0,iwPaintDy.y*10.0);}';
      function shader(type,source){
        const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
        if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;
      }
      const cases=[[1,1,true],[1,2,true],[3,3,false],[0,2,true],[2,0,false]];
      function render(mask){
        detail.vertexPageMask=mask;
        const vs=shader(gl.VERTEX_SHADER,head+'#define varying out\n'+detail.decoratePageMaskVertex(vert,true).replace('iwSetPageMask(nativeDetailPlane);','iwSetPageMask(flatPlane);'));
        const generated=detail.decorate(prefix,true);if(!generated.includes(tail))throw Error('page probe shader anchor missing');
        const fs=shader(gl.FRAGMENT_SHADER,head+'#define varying in\n#define texture2D texture\nout vec4 outColor;\n#define gl_FragColor outColor\n'+generated.replace(tail,output));
        const program=gl.createProgram();gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
        if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);gl.viewport(0,0,8,8);
        const loc=n=>gl.getUniformLocation(program,n);
        const pages=new Float32Array(64),u=new Float32Array(64),v=new Float32Array(64);
        for(let i=0;i<3;i++){pages[4*i+3]=i===1?2:1;u[4*i]=1;u[4*i+3]=i===0?16:0;v[4*i+1]=1;}
        gl.uniform4fv(loc('uNativeDetailPages[0]'),pages);gl.uniform4fv(loc('uNativeDetailU[0]'),u);gl.uniform4fv(loc('uNativeDetailV[0]'),v);
        gl.uniform1i(loc('uNativeDetailCount'),3);gl.uniform1f(loc('uNativeBaseSize'),1024);gl.uniform1f(loc('uNativeBasePpm'),3);
        const results=cases.map(([flat,smooth,active])=>{
          gl.uniform1f(loc('flatPlane'),flat);gl.uniform1f(loc('smoothPlane'),smooth);gl.drawArrays(gl.TRIANGLES,0,3);
          const bytes=new Uint8Array(8*8*4);gl.readPixels(0,0,8,8,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
          if(gl.getError()!==gl.NO_ERROR)throw Error('page mask probe GL error');
          if(bytes[0]!== (active?255:0)||bytes[2]===0||bytes[3]===0)throw Error('page mask probe inactive/wrong derivatives');
          return Array.from(bytes);
        });
        gl.deleteProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);return results;
      }
      try{
        const reference=render(false),candidate=render(true);
        if(JSON.stringify(reference)!==JSON.stringify(candidate))throw Error('page mask hit/fallback/derivative readback differs');
        return {cases:cases.length,pixels:cases.length*64,status:'passed'};
      }finally{detail.vertexPageMask=saved;gl.getExtension('WEBGL_lose_context')?.loseContext();}
    });
  }
  // Diagnostic only: separately capture actual render submissions and GPU
  // timestamps when supported. Never insert timer queries into A/B windows.
  // Scene render submissions include their internal shadow/resolve work.
  if(profilePasses){
    result.passProfile=await page.evaluate(async()=>{
      const G=__G,g=G.game,r=G.renderer,gl=r.getContext(),ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const render=r.render,rows=[],queries=[];let nested=0,frame=0;
      const original=nativeRenderCamera;
      G.camera.quaternion.copy(original.q);G.match.local.pos.y=original.feet;g.levelMat.userData.uniforms.uSeeOn.value=original.see;G.camera.updateMatrixWorld();
      r.render=function(scene,camera){
        if(nested)return render.apply(this,arguments);
        nested++;
        const target=r.getRenderTarget(),beforeCalls=r.info.render.calls,beforeTriangles=r.info.render.triangles;
        const kind=scene===G.paint.scene?'coarse-ink':scene===g.levelMat.userData.nativePaintDetail?.scene?'detail-ink':scene===G.scene?'world-scene':(scene?.name||'other-scene');
        const row={frame,kind,target:target?{width:target.width,height:target.height,samples:target.samples,depth:target.depthBuffer,stencil:target.stencilBuffer}:null,override:!!scene?.overrideMaterial,gpuMs:null};
        let query=null;
        if(ext&&!gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)){query=gl.createQuery();if(query)gl.beginQuery(ext.TIME_ELAPSED_EXT,query);}
        const start=performance.now();
        try{return render.apply(this,arguments);}
        finally{
          row.cpuSubmitMs=performance.now()-start;row.calls=r.info.render.calls-beforeCalls;row.triangles=r.info.render.triangles-beforeTriangles;
          if(query){gl.endQuery(ext.TIME_ELAPSED_EXT);queries.push({query,row});}
          rows.push(row);nested--;
        }
      };
      try{for(frame=0;frame<8;frame++){nativeRenderSeed(nativeRenderFrame++);g._frame(1/60);}}
      finally{r.render=render;}
      const pixel=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      let disjoint=!!(ext&&gl.getParameter(ext.GPU_DISJOINT_EXT));
      for(let attempt=0;queries.length&&attempt<10&&!disjoint;attempt++){
        for(let i=queries.length-1;i>=0;i--){const {query,row}=queries[i];if(gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)){row.gpuMs=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;gl.deleteQuery(query);queries.splice(i,1);}}
        if(queries.length)await new Promise(resolve=>setTimeout(resolve,20));
        disjoint=!!gl.getParameter(ext.GPU_DISJOINT_EXT);
      }
      for(const {query} of queries)gl.deleteQuery(query);
      if(disjoint)for(const row of rows)row.gpuMs=null;
      return {frames:8,timerSupported:!!ext,disjoint,gpuSamples:rows.filter(row=>row.gpuMs!==null).length,rows};
    });
  }
  result.nativePerfMetrics=await page.evaluate(()=>({display:__G.game.nativeWorld?.display?.group?.userData?.nativePerfMetrics,inkTileSize:__G.game.levelMesh?.tileSize,inkSelection:__G.game.levelMesh?.nativeInkSelectionMetrics,lighting:__G.game.levelMat?.userData?.nativeLightingApplied,lightingBasis:__G.game.levelMat?.userData?.nativeLightingBasis,lightingLuma:__G.game.levelMat?.userData?.nativeLightingLuma,reflectionRenders:__G.env?._nativeReflectionRenderCount||0,discardCount:__G.env?._nativeReflectionDiscardCount||0,shadowColorDiscards:__G.renderer?._nativeShadowColorDiscards||0}));
  const pm=result.nativePerfAfterTiming||result.nativePerfMetrics,before=result.nativePerfBeforeTiming||{};
  const applied={
    occlusion:(pm.display?.activeOccludedIndices||0)>(before.display?.activeOccludedIndices||0),
    cache:(pm.display?.sharedVertexMeshes||0)>0&&pm.display.cacheMissesAfter<pm.display.cacheMissesBefore,
    lighting:pm.lighting===true,
    framebuffer:((pm.discardCount||0)>(before.discardCount||0)||(pm.shadowColorDiscards||0)>(before.shadowColorDiscards||0))&&((pm.reflectionRenders||0)===(before.reflectionRenders||0)||(pm.discardCount||0)>(before.discardCount||0)),
  };
  // Complete images and performance evidence even for a no-op. The
  // comparator still rejects inactive candidates rather than masking them.
  result.nativePerfActivation=integrated?{experiment:'integrated',applied:selected.every(k=>applied[k]===true)&&(!pageMask||result.setup.nativeInkPageMask===true&&result.windows.some(w=>w.readyPagesMax>0))&&(!compact||result.setup.nativeRenderOptimization?.compactedMeshes>0),selected,profile,pageMask,compact,details:applied}:perfExperiment?{experiment:perfExperiment,applied:applied[perfExperiment]===true}:null;
  result.workersAfterImages=page.workers().length;
  assert.equal(result.errors.length,0);result.status='passed';
}catch(error){result.status='failed';result.error=error.stack;process.exitCode=1;}
finally{save();await browser.close();await new Promise(r=>server.close(r));}
console.log(JSON.stringify({status:result.status,fps:result.windows.map(w=>w.fps),error:result.error}));
