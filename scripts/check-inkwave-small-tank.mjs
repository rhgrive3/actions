#!/usr/bin/env node
// Actual emitted game, normal PlayerController/HUD frames, then responsive
// resize and ink-level changes. This is browser emulation, not device/S3 parity.
// The on-screen tank belongs to squid form: kid form shows the worn tank only,
// so the raster checks hold the real squid key and kid form must stay blank.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';
import { enterRangeFromMenu } from './lib/inkwave-range-menu-entry.mjs';
const [siteArg,outArg]=process.argv.slice(2);
if(!outArg)throw Error('Usage: node scripts/check-inkwave-small-tank.mjs <built-site> <evidence> [--webkit] [--dpr 1|2]');
const dprIndex=process.argv.indexOf('--dpr'),dprs=dprIndex<0?[1,2]:[Number(process.argv[dprIndex+1])];
assert(dprs.every(dpr=>dpr===1||dpr===2),'supported DPR matrix');
const site=path.resolve(siteArg),out=path.resolve(outArg),useWebkit=process.argv.includes('--webkit');
fs.mkdirSync(out,{recursive:true});
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp'};
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://x').pathname;
 if(u==='/favicon.ico'){res.writeHead(204);res.end();return;}
 const file=path.resolve(site,u==='/'?'index.html':u.slice(1));
 if(!file.startsWith(site+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
 res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});fs.createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const identity=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json'))),errors=[];
const sourceCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert.match(sourceCommit,/^[0-9a-f]{40}$/);
const result={sourceCommit,buildIdentity:{contentHash:identity.contentHash,inputHash:identity.inputHash},environment:useWebkit?'WebKit Linux emulated touch':'Chromium Linux SwiftShader',physicalDevice:false,startups:[],cases:[]};
let browser,page;
const save=()=>fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({...result,errors},null,2));
try {
 browser=useWebkit?await webkit.launch({headless:true}):await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
 for(const dpr of dprs) {
  page=await browser.newPage({viewport:{width:320,height:568},deviceScaleFactor:dpr,hasTouch:useWebkit,isMobile:useWebkit});
  page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const bootStarted=Date.now();
  const startup={dpr,elapsedMs:null,entry:null};result.startups.push(startup);
  // Bounds a hung start only. Passing Chromium runs needed up to 331 s in all on slow
  // software renderers, and one 240 s wait ended just as the range came up.
  const entry=await enterRangeFromMenu(page,'http://127.0.0.1:'+server.address().port,{touch:useWebkit,firstRunTouchPreset:useWebkit,timeout:420000,onProgress:receipt=>{startup.entry=receipt;save();}});
  await page.evaluate(()=>{window.__inkwave.debug.freeze();window.__inkwave.debug.freezeBots();});
  Object.assign(startup,{elapsedMs:Date.now()-bootStarted,entry});save();console.log('startup',JSON.stringify(result.startups.at(-1)));
  const kid=await page.evaluate(async()=>{
   const g=window.__inkwave,h=window.__G.hud,a=window.__G.local,cv=h.tankCanvas;
   const pixels=()=>{let n=0;const data=h.tankCtx.getImageData(0,0,cv.width,cv.height).data;for(let i=3;i<data.length;i+=4)if(data[i])n++;return n;};
   for(let i=0;i<6;i++){a.ink=50;g._frame(1/30);await new Promise(resolve=>requestAnimationFrame(resolve));}
   return {form:a.form,hudVisible:getComputedStyle(h.el).display!=='none',canvasVisibility:getComputedStyle(cv).visibility,opaque:pixels(),level:h._tank.level};
  });
  startup.kid=kid;save();
  assert.equal(kid.form,'kid');assert(kid.hudVisible);assert.equal(kid.canvasVisibility,'hidden','kid form hides the on-screen tank');
  assert.equal(kid.opaque,0,'kid form does not paint the on-screen tank');assert(kid.level<.6,'the tank level still follows the ink');
  // Hold the squid control of the running input mode. A touch phone in portrait shows the
  // rotate notice and takes no game input, so squid form is entered in landscape and carried
  // through the portrait sizes. Turning the screen cancels held touches, and that event can
  // arrive after the press: press again as a player would, until the hold has settled.
  const holdSquid=async()=>{
   if(!useWebkit)await page.keyboard.down('ShiftLeft');
   try {
    await page.waitForFunction(touchInput=>{
     const G=window.__G,touch=G.input.mobile,hold=window.__squidHold??={held:0,presses:0,frames:0};
     window.__inkwave._frame(1/30);hold.frames++;
     if(touchInput&&!touch.down('squid')){
      hold.held=0;
      if(!G.match.controller.enabled)return false;
      const button=touch.els.squid,r=button.getBoundingClientRect();hold.presses++;
      button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,composed:true,pointerId:70+hold.presses,pointerType:'touch',isPrimary:true,button:0,buttons:1,clientX:r.x+r.width/2,clientY:r.y+r.height/2}));
      return false;
     }
     hold.held=G.local.form==='squid'?hold.held+1:0;
     return hold.held>=6;
    },useWebkit,{timeout:60000});
   } finally {
    (startup.squidHolds??=[]).push(await page.evaluate(()=>{
     const G=window.__G,hold=window.__squidHold;window.__squidHold=undefined;
     return {...hold,form:G.local.form,enabled:G.match.controller.enabled,blocked:!!G.match.controller.orientationBlocked,viewport:[innerWidth,innerHeight]};
    }));save();
   }
  };
  if(useWebkit){await page.setViewportSize({width:960,height:640});await page.evaluate(()=>window.__inkwave._frame(1/30));}
  await holdSquid();
  for(const [width,height] of [[320,568],[360,800],[390,844],[960,640],[320,200],[844,390],[960,640]]) {
   await page.setViewportSize({width,height});
   const caseStarted=Date.now();
   if(useWebkit&&width>height){await page.evaluate(()=>window.__inkwave._frame(1/30));await holdSquid();}
   const row=await page.evaluate(async()=>{
    const G=window.__G,g=window.__inkwave,h=G.hud,cv=h.tankCanvas,a=G.local;
    // DPR2 on software GPUs settles its live HUD level more slowly. Use an
    // explicitly bounded second cadence, never replace the actual render path.
    const cadenceFrames=window.devicePixelRatio>1?12:6;
    const snapshots=[],nativePixels=[];
    // Bounded scalar-only evidence; no DOM/layout read, extra frame or render.
    const scalarObservation={frames:[],dropped:0,limit:3*cadenceFrames};
    const scalarState=()=>({wallMs:Date.now(),monoMs:performance.now(),gameTime:G.time,gameFrame:g._frameN??null,hudTime:h._t??null,
     frozen:g.frozen??null,matchState:G.match?.state??null,matchPaused:G.match?.paused??null,
     sampledActorNid:a.nid??null,sampledActorLife:a.netLife??null,sampledActorIsCurrent:a===G.local,sampledActorIsMatchLocal:a===G.match?.local,
     hudStillCurrent:h===G.hud,actorInk:a.ink,currentActorInk:G.local?.ink??null,hudInputInk:h._tank?.prevInk??null,level:h._tank?.level??null});
    for(const ink of [100,0,50]) {
     // Let real input, actor, HUD interpolation/throttle and renderer execute.
     // No tank visibility, dimensions, method or controller replacement.
     // Six real frames suffice at DPR1; DPR2 uses twelve render frames to
     // settle the live interpolation without forcing any tank state.
     // Yield each real render to the browser instead of queuing 72 GPU frames
     // synchronously before asking its compositor for a screenshot.
     for(let i=0;i<cadenceFrames;i++){
      a.ink=ink;const observation={requestedInk:ink,requestedDt:1/30,frame:i,before:scalarState()};
      g._frame(1/30);observation.afterFrame=scalarState();
      await new Promise(resolve=>requestAnimationFrame(resolve));observation.afterYield=scalarState();
      if(scalarObservation.frames.length<scalarObservation.limit)scalarObservation.frames.push(observation);else scalarObservation.dropped++;
     }
     const pixels=h.tankCtx.getImageData(0,0,cv.width,cv.height).data;
     let opaque=0,coloured=0,checksum=0;
     for(let i=0;i<pixels.length;i+=4){if(pixels[i+3])opaque++;if(pixels[i+3]&&Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2])>20)coloured++;for(let j=0;j<4;j++)checksum=(Math.imul(checksum,31)+pixels[i+j])>>>0;}
     nativePixels.push(pixels);
     snapshots.push({ink,level:h._tank.level,opaque,coloured,checksum,width:cv.width,height:cv.height,png:cv.toDataURL()});
    }
    const c=h._tankCache,style=getComputedStyle(h.tank),canvasStyle=getComputedStyle(cv);
    const roi={x0:Math.floor(c.wx),x1:Math.ceil(c.wx+c.ww),y0:Math.ceil(c.wy+c.wh*.7),y1:Math.floor(c.wy+c.wh*.85)+1};
    const distance=(a,b,box={x0:0,x1:cv.width,y0:0,y1:cv.height})=>{
     if(a.length!==b.length)throw Error('tank dimensions changed within ink-state samples');
     let pixels=0,changedPixels=0,rgbL1=0,alphaL1=0,maxRgb=0,maxAlpha=0;
     for(let y=box.y0;y<box.y1;y++)for(let x=box.x0;x<box.x1;x++){
      const i=(y*cv.width+x)*4;let changed=false;pixels++;
      for(let k=0;k<4;k++){const d=Math.abs(a[i+k]-b[i+k]);changed ||= d>0;if(k===3){alphaL1+=d;maxAlpha=Math.max(maxAlpha,d);}else{rgbL1+=d;maxRgb=Math.max(maxRgb,d);}}
      if(changed)changedPixels++;
     }
     return {pixels,changedPixels,rgbL1,alphaL1,maxRgb,maxAlpha};
    };
    // Isolate the shipped draw method on a separate canvas at the SAME client
    // and backing dimensions. Fixed outline/no subline removes mixed-pixel
    // ambiguity; the lower-well ROI excludes the full/half meniscus and foot.
    // The live game's canvas, state, method and drawing remain untouched.
    const probe=(level,suppressInk=false)=>{
     const canvas=document.createElement('canvas');canvas.style.cssText=`position:fixed;left:-10000px;top:0;width:${cv.clientWidth}px;height:${cv.clientHeight}px`;
     document.body.append(canvas);
     try {
      const ctx=canvas.getContext('2d'),p=Object.create(h);let suppressedRects=0;
      Object.assign(p,{_L:{...h._L},_tank:{...h._tank,level,bubbles:[]},tankCanvas:canvas,tankCtx:ctx,_tankCache:undefined,_s3TankElapsed:0,_s3TankDrawn:false});
      if(suppressInk){ctx.fillStyle=h._L.tankCol[1];const inkStyle=ctx.fillStyle,fill=ctx.fillRect;ctx.fillRect=function(...args){if(this.fillStyle===inkStyle){suppressedRects++;return;}return fill.apply(this,args);};}
      h._drawTank.call(p,1/30,0,false,false);
      if(canvas.width!==cv.width||canvas.height!==cv.height)throw Error('isolated probe changed tank dimensions');
      return {pixels:ctx.getImageData(0,0,canvas.width,canvas.height).data,png:canvas.toDataURL(),suppressedRects};
     } finally {canvas.remove();}
    };
    const full=probe(1),empty=probe(0),half=probe(.5),noInk=probe(1,true);
    const inkProbe={roi,fullVsEmpty:distance(full.pixels,empty.pixels,roi),halfVsEmpty:distance(half.pixels,empty.pixels,roi),suppressedFullVsEmpty:distance(noInk.pixels,empty.pixels,roi),suppressedRects:noInk.suppressedRects,images:[{name:'full',png:full.png},{name:'empty',png:empty.png},{name:'half',png:half.png},{name:'suppressed-full',png:noInk.png}]};
    return {viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,canvas:[cv.clientWidth,cv.clientHeight,cv.width,cv.height],well:{x:c.wx,y:c.wy,width:c.ww,height:c.wh},form:a.form,hudVisible:getComputedStyle(h.el).display!=='none',tankDisplay:style.display,tankVisibility:style.visibility,tankOpacity:style.opacity,canvasDisplay:canvasStyle.display,canvasVisibility:canvasStyle.visibility,snapshots,nativeFullVsEmpty:distance(nativePixels[0],nativePixels[1]),inkProbe,cadenceFrames,scalarObservation};
   });
   row.elapsedMs=Date.now()-caseStarted;row.framesPerInkState=row.cadenceFrames;row.frameDt=1/30;
   const prefix=`${width}x${height}-dpr${dpr}-${result.cases.length+1}`;
   for(const [name,shot] of [...row.snapshots.map(s=>['native-'+s.ink,s]),...row.inkProbe.images.map(s=>['probe-'+s.name,s])]){
    shot.image=`${prefix}-${name}.png`;fs.writeFileSync(path.join(out,shot.image),Buffer.from(shot.png.split(',')[1],'base64'));delete shot.png;
   }
   result.cases.push(row);save();console.log(JSON.stringify(row));
   assert.deepEqual(row.viewport,[width,height]);assert.equal(row.dpr,dpr);assert.equal(row.form,'squid');
   assert(row.hudVisible&&row.tankDisplay!=='none'&&row.tankVisibility!=='hidden'&&Number(row.tankOpacity)>0&&row.canvasDisplay!=='none'&&row.canvasVisibility==='visible','tank remains visible');
   const u=Math.min(width*.01,height*.017778),cw=Math.round(Math.max(22,u*3.1)),ch=Math.round(Math.max(58,u*8.2)),scale=Math.min(2,dpr);
   assert.deepEqual(row.canvas,[cw,ch,Math.round(cw*scale),Math.round(ch*scale)],'real responsive CSS and backing dimensions');
   assert(row.well.width>0&&row.well.height>0);
   // Raster smoke only: the canvas also contains the outline and subcost line.
   // These counts/checksums are not an isolated ink-coverage or visual-parity metric.
   assert(row.snapshots.every(s=>s.opaque>0));
   const requireInk=(delta)=>assert(delta.pixels>0&&delta.rgbL1+delta.alphaL1>0,'native ink fill must contribute pixels in the lower well');
   requireInk(row.inkProbe.fullVsEmpty);requireInk(row.inkProbe.halfVsEmpty);
   assert.equal(row.inkProbe.suppressedRects,1,'negative control suppresses only the isolated liquid fill');
   assert.throws(()=>requireInk(row.inkProbe.suppressedFullVsEmpty),/native ink fill/,'same pixel contract rejects the no-ink counterfactual');
   assert(row.snapshots[0].level>.9&&row.snapshots[1].level<.1&&row.snapshots[2].level>.4&&row.snapshots[2].level<.6);
   assert.notEqual(row.snapshots[0].checksum,row.snapshots[1].checksum,'full/empty states change the visible canvas');
   assert.deepEqual(errors,[]);
   await page.screenshot({path:path.join(out,`${width}x${height}-dpr${dpr}-${result.cases.length}.png`),timeout:120000});
  }
  await page.close();page=null;
 }
 save();assert.deepEqual(errors,[]);
} catch(error) {
 result.failure=String(error);save();if(page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw error;
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
