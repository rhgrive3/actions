#!/usr/bin/env node
// Acceptance through the real emitted game's index.html, native locker and
// 2D equipment cards and non-gear Character showcase. Chromium emulation only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {chromium,devices} from 'playwright';
import http from 'node:http';

const arg = name => { const i=process.argv.indexOf(name); return i<0 ? null : process.argv[i+1]; };
const source=path.resolve(arg('--source')||'_site');
const evidence=path.resolve(arg('--evidence-dir')||'.ci-scratch/locker-gear-catalog');
fs.mkdirSync(evidence,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(path.join(source,'inkwave-build.json')));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
assert.equal(digest(JSON.stringify(manifest.artifacts)),manifest.contentHash);
for(const rel of ['src/ui/menus.js','src/game/showcase.js','styles/ui.css','styles/mobile.css'])
  assert.equal(digest(fs.readFileSync(path.join(source,rel))),manifest.artifacts[rel],rel);
const component = process.argv.includes('--component');
const fixture = process.argv.includes('--fixture') || component;
const fixtureHTML = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/styles/ui.css"><link rel="stylesheet" href="/styles/mobile.css"><link rel="stylesheet" href="/patches/splatoon3/ui.css">
<style>html,body{margin:0;overflow:hidden;background:#151822}#ui-root{position:fixed;inset:0}</style>
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/jsm/"}}</script>
<div id="ui-root"></div><script type="module">
import {Menus} from '/src/ui/menus.js';
import {G} from '/src/core/ctx.js';
import {MockNet} from '/src/net/mock.js';
import {DEFAULT_SETTINGS} from '/src/config.js';
import {install} from '/patches/splatoon3/runtime/install.mjs';
${component?`import * as THREE from 'three';
import { Showcase } from '/src/game/showcase.js';
import { Character } from '/src/game/character.js';
import { renderLockerStage } from '/patches/local-quality/locker-stage.mjs';`:' '}
install(await fetch('/patches/splatoon3/profile.json').then(r=>r.json()));
let settings={...DEFAULT_SETTINGS},profile=JSON.parse(localStorage.getItem('inkwave.profile')),loadout={weapon:'shooter'};
G.settings=settings;G.net=new MockNet();window.lockerGearG=G;G.mode='menu';
const api={getSettings:()=>settings,setSetting:(k,v)=>settings[k]=v,setSettings:v=>{settings={...v};G.settings=settings},
 getProfile:()=>profile,setProfile:v=>Object.assign(profile,v),setProfileName:v=>profile.name=v,
 setProfileStyle:v=>{profile.style={...v};localStorage.setItem('inkwave.profile',JSON.stringify(profile));},
 getLoadout:()=>loadout,setLoadout:v=>Object.assign(loadout,v)};
${component?`G.renderer=new THREE.WebGLRenderer({antialias:false,alpha:true,preserveDrawingBuffer:true});
G.renderer.setPixelRatio(1);G.renderer.setSize(Math.min(720,innerWidth),Math.min(450,innerHeight),false);
G.renderer.domElement.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none';
document.body.prepend(G.renderer.domElement);G.renderer.outputColorSpace=THREE.SRGBColorSpace;
G.renderer.toneMapping=THREE.ACESFilmicToneMapping;G.renderer.toneMappingExposure=.94;
G.teamColors=[new THREE.Color('#a3e437'),new THREE.Color('#ad42df')];
const showcase=new Showcase(G.renderer,Character);`:`const showcase={mode:null,chars:[],showLocker(st){this.mode='locker';this.chars=[{style:{...st}}];},setStyle(st){this.style={...st};if(this.mode==='locker')this.chars=[{style:{...st}}];},hide(){this.mode=null;this.chars=[];}};`}

G.game={profile,api,showcase};G.game.menus=new Menus(document.getElementById('ui-root'),api);
${component?'G.env={envMap:null};showcase._warmup();window.lockerComponentRender=()=>renderLockerStage(G.game,G,1/30);':''}
window.addEventListener('keydown',e=>{if(G.game.menus.handleKey(e)&&document.activeElement?.tagName!=='INPUT')e.preventDefault()});
G.game.menus.show('main',{wipe:false});
${component?`setInterval(()=>G.game.menus.update(1/60),16);setInterval(()=>{if(showcase.mode==='locker')renderLockerStage(G.game,G,1/10);},200);`:'setInterval(()=>G.game.menus.update(1/60),16);'}
</script></html>`;
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2','.mp3':'audio/mpeg'};
const server=http.createServer((req,res)=>{
 try {
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(fixture&&pathname==='/__locker-fixture'){res.writeHead(200,{'content-type':'text/html'});return res.end(fixtureHTML);}
  const file=path.resolve(source,'.'+pathname);
  if(!file.startsWith(source+path.sep)||!fs.statSync(file).isFile())throw Error('Missing');
  res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream','cache-control':'no-store'});fs.createReadStream(file).pipe(res);
 } catch { res.writeHead(404);res.end('Missing'); }
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const base='http://127.0.0.1:'+server.address().port+(fixture?'/__locker-fixture':'/index.html')+'?netmock=1&mockauto=0&mocklat=0&news=0';
const cases=[
 ['desktop',{viewport:{width:1440,height:900},hasTouch:false}],
 ['phone-portrait',{...devices['iPhone 13'],viewport:{width:390,height:844}}],
 ['phone-landscape',{...devices['iPhone 13 landscape'],viewport:{width:844,height:390}}],
 ['tablet-landscape',{...devices['iPad Mini landscape'],viewport:{width:1024,height:768}}],
];
const selected=(arg('--cases')||'').split(',').filter(Boolean);
assert(selected.every(name=>cases.some(([n])=>n===name)));
const report={kind:component?'production-showcase-character-locker-fixture':fixture?'production-menu-locker-state-fixture':'real-game-locker-gear-catalogue',source,contentHash:manifest.contentHash,browser:null,realDevice:false,realShowcase:!fixture||component,cases:[]};
const write=()=>fs.writeFileSync(path.join(evidence,'locker-gear-result.json'),JSON.stringify(report,null,2)+'\n');
let browser;
try{
 browser = await chromium.launch({headless:true,executablePath:arg('--browser')||undefined,
  args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 report.browser=browser.version();
 for(const [name,config] of cases){
  if(selected.length&&!selected.includes(name))continue;
  const row={name,viewport:config.viewport,touch:!!config.hasTouch,status:'running',checks:[],errors:[]};report.cases.push(row);write();
  const ctx=await browser.newContext({...config,reducedMotion:'reduce'});
  const page=await ctx.newPage();page.setDefaultTimeout(45000);
  page.on('pageerror',e=>row.errors.push(e.message));
  const stage=s=>{row.stage=s;write();console.log(name,s);};
  try{
   await page.addInitScript(()=>{
    if(localStorage.getItem('inkwave.profile'))return;
    localStorage.setItem('inkwave.settings',JSON.stringify({quality:'low',lang:'ja',shadows:false,bloom:false,minimap:false}));
    localStorage.setItem('inkwave.profile',JSON.stringify({name:'Locker Proof',level:1,xp:0,weapon:'shooter',style:{species:'inkling',hair:0,skin:0,eyes:0,brows:0,hat:0,outfit:0}}));
   });
   stage('navigating');
   await page.goto(base,{waitUntil:'domcontentloaded',timeout:60000});
   stage('domcontentloaded');
   if(!fixture)await page.evaluate(async()=>{globalThis.lockerGearG=(await import(new URL('src/core/ctx.js',document.baseURI))).G;});
   await page.waitForFunction(()=>!!globalThis.lockerGearG?.game?.menus&&lockerGearG.mode!=='boot'||!!document.getElementById('boot-error')?.textContent,null,{timeout:180000});
   if(!fixture)assert(!(await page.locator('#boot-error').textContent()),'native boot error');
   stage('native boot ready');
   const active=()=>page.locator('.iw-screen:not(.is-leaving)');
   const click=async loc=>{await loc.scrollIntoViewIfNeeded();if(config.hasTouch)await loc.tap();else await loc.click();};
   const waitScreen=async screen=>page.waitForFunction(s=>lockerGearG.game.menus.current===s&&lockerGearG.game.menus._scr?.el?.isConnected&&!lockerGearG.game.menus._scr.el.classList.contains('is-leaving'),screen);
   if(await page.evaluate(()=>lockerGearG.game.menus.current)==='title'){
    const start=active().locator('.iw-launch__start, .iw-title__press').first();await click(start);await waitScreen('main');
   }else await waitScreen('main');
   stage('main');
   await click(active().locator('[data-id="locker"]').first());await waitScreen('locker');
   stage('locker');
   const screen=page.locator('.iw-locker:not(.is-leaving)');
   const tab=key=>screen.locator('[data-id="ltab-'+key+'"]');
   const tile=(key,i)=>screen.locator('[data-id="lt-'+key+'-'+i+'"]');
   const candidate=()=>page.evaluate(()=>document.querySelector('.iw-lgear-card.is-preview')?.dataset.id||null);
   const noGear3D=()=>page.evaluate(()=>({mode:lockerGearG.game.showcase.mode,canvases:document.querySelectorAll('.iw-locker--gear-catalogue .iw-lgear-card canvas,.iw-locker--gear-catalogue .iw-lgear-preview canvas').length}));
   const actual=()=>page.evaluate(()=>({profile:lockerGearG.game.api.getProfile().style,saved:JSON.parse(localStorage.getItem('inkwave.profile')).style}));
   await click(tab('hat'));stage('headgear tab');
   await page.waitForSelector('.iw-locker--gear-catalogue[data-gear-category="hat"]');
   assert.equal(await screen.locator('.iw-lgear-card').count(),12);
   const grid=await screen.locator('.iw-lgrid').evaluate(el=>({columns:getComputedStyle(el).gridTemplateColumns.split(' ').length,width:el.getBoundingClientRect().width}));
   assert.equal(grid.columns,4,'headgear grid has four columns');
   row.checks.push({kind:'native-catalogue',cards:12,columns:grid.columns});
   const layout=await screen.evaluate(el=>{
    const bounds=sel=>{
     const {left,right,top,bottom,width,height}=el.querySelector(sel).getBoundingClientRect();
     return {left,right,top,bottom,width,height};
    };
    const paper=getComputedStyle(el).backgroundColor;
    return {paper, shelf:bounds('.iw-lpanel'), detail:bounds('.iw-lgear-preview'), art:bounds('.iw-lgear-preview-art'),
     dock:bounds('.iw-lgear-dock'), card:bounds('.iw-lgear-card')};
   });
   assert.equal(layout.paper,'rgb(238, 237, 227)','light paper backdrop');
   assert(layout.art.width>=44&&layout.art.height>=44,'2D art is visible');
   assert(layout.card.width>=44&&layout.card.height>=44,'equipment card hit area is at least 44 px');
   if(config.viewport.width>config.viewport.height)
    assert(layout.detail.left>=layout.shelf.right,'wide mode keeps 2D preview to the right of the shelf');
   assert(layout.dock.left>=0&&layout.dock.right<=config.viewport.width,'equipment dock stays within the viewport');
   row.checks.push({kind:'flat-equipment-layout',...layout});

   assert.deepEqual(await noGear3D(),{mode:null,canvases:0},'equipment tab disables showcase and canvas portraits');
   const art=await screen.locator('.iw-lgear-card .iw-ltile__art').evaluateAll(nodes=>nodes.map(n=>n.innerHTML));
   assert(new Set(art).size===12,'native hat pictograms differ');
   row.checks.push({kind:'2d-equipment-only',distinct: new Set(art).size});
   const original=await actual();
   const first=tile('hat',1);
   assert.equal(original.profile.hat,0);
   if(config.hasTouch)await click(first);
   else{
    const box=await first.boundingBox();assert(box);
    await page.mouse.move(box.x-6,box.y+box.height/2);await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:5});
   }
   stage('try hat');
   await page.waitForFunction(()=>document.querySelector('.iw-lgear-card.is-preview')?.dataset.id==='lt-hat-1');
   assert.deepEqual(await noGear3D(),{mode:null,canvases:0});stage('hat candidate shown');
   assert.deepEqual(await actual(),original,'try-on never updates profile or storage');
   assert(await tile('hat',0).evaluate(e=>e.classList.contains('is-on')));
   assert(!await tile('hat',1).evaluate(e=>e.classList.contains('is-on')));
   row.checks.push({kind:'2d-candidate',candidate:await candidate(),saved:original.saved.hat,dock:await screen.locator('[data-id="locker-gear-dock-hat"]').innerText()});
   await page.screenshot({path:path.join(evidence,name+'-hat-preview.png')});
   await click(screen.locator('.iw-lgear-equip'));
   await page.waitForFunction(()=>lockerGearG.game.api.getProfile()?.style?.hat===1);
   assert.equal((await actual()).saved.hat,1);
   assert(await tile('hat',1).evaluate(e=>e.classList.contains('is-on')));
   row.checks.push({kind:'explicit-equip',profile:await actual()});
   if(component){
    await click(tab('hair'));
    await page.waitForFunction(()=>lockerGearG.game.showcase.mode==='locker'&&lockerGearG.game.showcase.chars[0]?.style.hat===1);
    await click(tab('hat'));
    await page.waitForFunction(()=>lockerGearG.game.showcase.mode==null);
    assert.deepEqual(await noGear3D(),{mode:null,canvases:0});
    row.checks.push({kind:'confirmed-hat-visible-after-return-to-character'});
   }

   let confirmedHat=1;
   if(fixture&&!component){
    // Simulate stylus pointer delivery through the real menu bindings.
    // A physical Pencil/device is not claimed; this checks DOM event semantics.
    const pen=tile('hat',2);
    const penTap=()=>pen.evaluate(el=>{
      el.dispatchEvent(new PointerEvent('pointerdown',{pointerId:41,pointerType:'pen',bubbles:true,button:0}));
      el.dispatchEvent(new PointerEvent('pointerup',{pointerId:41,pointerType:'pen',bubbles:true,button:0}));
      el.click();
    });
    await penTap();assert.equal((await actual()).saved.hat,1,'first pen tap previews');
    await pen.evaluate(el=>{
      el.dispatchEvent(new PointerEvent('pointercancel',{pointerId:41,pointerType:'pen',bubbles:true}));
      el.click();
    });assert.equal((await actual()).saved.hat,1,'cancelled pen late click does not save');
    await penTap();assert.equal((await actual()).saved.hat,1,'fresh pen gesture is not armed');
    await penTap();assert.equal((await actual()).saved.hat,2,'second pen tap commits');
    confirmedHat=2;
    if(config.hasTouch){
      const touchTarget=tile('hat',3);
      await click(touchTarget);assert.equal((await actual()).saved.hat,2,'first real touchscreen tap previews');
      await click(touchTarget);assert.equal((await actual()).saved.hat,3,'second real touchscreen tap commits');
      confirmedHat=3;
    }
    row.checks.push({kind:'pen-touch-cancel-double-confirm',savedHat:confirmedHat});
   }

   await click(tab('outfit'));
   await page.waitForSelector('.iw-locker--gear-catalogue[data-gear-category="outfit"]');
   assert.equal(await screen.locator('.iw-lgear-card').count(),10);
   const next=tile('outfit',1);
   if(config.hasTouch)await click(next);
   else{
    const box=await next.boundingBox();assert(box);
    await page.mouse.move(box.x-6,box.y+box.height/2);await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:5});
   }
   await page.waitForFunction(()=>document.querySelector('.iw-lgear-card.is-preview')?.dataset.id==='lt-outfit-1');
   assert.deepEqual(await noGear3D(),{mode:null,canvases:0});
   assert.equal((await actual()).saved.outfit,0);
   await page.screenshot({path:path.join(evidence,name+'-outfit-preview.png')});
   // Discard an unconfirmed choice when navigating away; re-enter and check both
   // real saved indices and equipped 2D card selection.
   await click(screen.locator('.iw-backbtn').first());await waitScreen('main');stage('left locker');
   const exited=await actual();assert.equal(exited.saved.hat,confirmedHat);assert.equal(exited.saved.outfit,0);
   await page.waitForTimeout(220);await click(active().locator('[data-id="locker"]').first());await waitScreen('locker');
   stage('reentered locker');
   // Do not move a mouse over an unequipped card just after reopening: that
   // would be a new explicit try-on rather than testing the discarded state.
   if(!config.hasTouch)await page.mouse.move(config.viewport.width-5,config.viewport.height-5);
   row.checks.push({kind:'reentry-before-restore-wait',profile:await actual(),showcase:await candidate(),
    preview:await screen.locator('.iw-lgear-preview-text').innerText()});write();
   await page.waitForFunction(()=>document.querySelector('.iw-lgear-card.is-preview')?.dataset.id==='lt-outfit-0');
   assert.deepEqual(await noGear3D(),{mode:null,canvases:0});
   const after=await actual();assert.equal(after.saved.hat,confirmedHat);assert.equal(after.saved.outfit,0);
   row.checks.push({kind:'exit-discards-candidate',profile:after.profile,showcase:await candidate()});
   await page.screenshot({path:path.join(evidence,name+'-restored.png')});
   // The gear-only bypass must not affect the character editor.
   await click(tab('hair'));
   await page.waitForFunction(()=>lockerGearG.game.showcase.mode==='locker');
   assert(!await screen.evaluate(e=>e.classList.contains('iw-locker--gear-catalogue')));
   assert(await screen.locator('.iw-lgear-preview').isHidden());
   assert(await screen.locator('.iw-lgear-dock').isHidden());
   await click(tab('hat'));
   await page.waitForFunction(()=>lockerGearG.game.showcase.mode==null);
   assert.deepEqual(await noGear3D(),{mode:null,canvases:0});
   await click(tab('face'));
   await page.waitForFunction(()=>lockerGearG.game.showcase.mode==='locker');
   assert(!await screen.evaluate(e=>e.classList.contains('iw-locker--gear-catalogue')));
   assert(await screen.locator('.iw-lgear-preview').isHidden());
   await click(tab('outfit'));
   await page.waitForFunction(()=>lockerGearG.game.showcase.mode==null);
   assert.deepEqual(await noGear3D(),{mode:null,canvases:0});
   row.checks.push({kind:'character-and-face-editors-still-use-showcase'});
   assert.deepEqual(row.errors,[],'browser runtime errors');row.status='passed';
  }catch(e){row.status='failed';row.error=e.stack||String(e);try{await page.screenshot({path:path.join(evidence,name+'-failed.png')});}catch{};}
  finally{await ctx.close();write();console.log(name,row.status,row.error||'');}
 }
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));write();}
assert(report.cases.length>0&&report.cases.every(c=>c.status==='passed'),'not every real-game locker case passed');
