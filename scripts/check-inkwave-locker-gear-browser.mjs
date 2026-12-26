#!/usr/bin/env node
// Acceptance for equipment inside Loadout and the character-only locker. Chromium emulation only.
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
const missingReference = process.argv.includes('--missing-reference');
assert(!missingReference || component, '--missing-reference requires --component');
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
 setProfileStyle:v=>{window.styleSaves=(window.styleSaves||0)+1;profile.style={...v};localStorage.setItem('inkwave.profile',JSON.stringify(profile));},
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
${component?`setInterval(()=>{G.game.menus.update(1/60); if(G.game.menus.current==='loadout')showcase.render();},50);setInterval(()=>{if(showcase.mode==='locker')renderLockerStage(G.game,G,1/10);},200);`:'setInterval(()=>G.game.menus.update(1/60),16);'}
</script></html>`;
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2','.mp3':'audio/mpeg','.wasm':'application/wasm'};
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
 ['android-short',{...devices['Pixel 7 landscape'],viewport:{width:740,height:280}}],
 ['tablet-landscape',{...devices['iPad Mini landscape'],viewport:{width:1024,height:768}}],
];
const selected=(arg('--cases')||'').split(',').filter(Boolean);
assert(selected.every(name=>cases.some(([n])=>n===name)));
const report={kind:component?'production-showcase-loadout-fixture':fixture?'production-menu-loadout-state-fixture':'real-game-loadout-gear-catalogue',source,contentHash:manifest.contentHash,browser:null,realDevice:false,realShowcase:!fixture||component,cases:[]};
const write=()=>fs.writeFileSync(path.join(evidence,'locker-gear-result.json'),JSON.stringify(report,null,2)+'\n');
let browser;
try{
 browser = await chromium.launch({headless:true,executablePath:arg('--browser')||undefined,
  args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 report.browser=browser.version();
 for(const [name,config] of cases){
  if(selected.length&&!selected.includes(name))continue;
  const row={name,viewport:config.viewport,touch:!!config.hasTouch,status:'running',checks:[],errors:[]};report.cases.push(row);write();
  const ctx=await browser.newContext({...config,deviceScaleFactor:1,reducedMotion:'reduce'});
  const page=await ctx.newPage();page.setDefaultTimeout(45000);
  const modelAsset = '/local-hair/ink/hair/005/mesh.json';
  const modelResponses = [];
  const gearRequests = [];
  page.on('request', req => {
    const pathname = new URL(req.url()).pathname;
    if (/\/assets\/gp\/[hcs]\d{2}\.png$/.test(pathname)) gearRequests.push(pathname);
  });
  page.on('response', r=> {
    const url = new URL(r.url());
    const stablePath = url.pathname.replace(/^\/_versions\/[a-f0-9]{64}(?=\/)/, '');
    if (url.origin === new URL(base).origin && stablePath === modelAsset) modelResponses.push(r.status());
  });
  if (missingReference) await page.route('**'+modelAsset, route=>route.fulfill({status:404,body:'missing test asset'}));
  page.on('pageerror',e=>row.errors.push(e.message));
  const stage=s=>{row.stage=s;write();console.log(name,s);};
  try{
   await page.addInitScript(()=>{
    if(localStorage.getItem('inkwave.profile'))return;
    localStorage.setItem('inkwave.settings',JSON.stringify({quality:'low',lang:'ja',shadows:false,bloom:false,minimap:false}));
    localStorage.setItem('inkwave.profile',JSON.stringify({name:'プレイヤー',level:1,xp:0,weapon:'shooter',style:{species:'inkling',hair:2,referenceHair:'005',referenceHairSpecies:'inkling',referenceHairFallback:2,skin:0,eyes:0,brows:0,hat:0,outfit:0}}));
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
   assert.deepEqual(gearRequests, [], 'home does not request equipment catalogue photos');
   // The fixture does not need scene warmup for the home button, and opens the exact loadout route.
   await page.waitForFunction(()=>performance.now()-lockerGearG.game.menus._shownAt>=220);
   if(!fixture && config.hasTouch){
    const chooser=page.locator('.iw-touch-preset');
    if(await chooser.isVisible()){
     await click(chooser.locator('.iw-preset-two'));
     await chooser.waitFor({state:'hidden'});
    }
   }
   if(fixture)await page.evaluate(()=>{const m=lockerGearG.game.menus;m.wipe.cancel();m.show('loadout',{wipe:false,push:true,force:true});});
   else await click(active().locator('[data-id="loadout"]').first());
   await waitScreen('loadout');
   const screen=page.locator('.iw-loadout:not(.is-leaving)');
   const byId=id=>screen.locator(`[data-id="${id}"]`);
   const actual=()=>page.evaluate(()=>({
    profile:lockerGearG.game.api.getProfile().style,saved:JSON.parse(localStorage.getItem('inkwave.profile')).style,
    weapon:lockerGearG.game.api.getLoadout().weapon,saves:window.styleSaves||0,
   }));
   const capture=label=>page.screenshot({path:path.join(evidence,name+'-'+label+'.png'),animations:'disabled',timeout:30000});
   const hit=loc=>loc.evaluate(el=>{
    const r=el.getBoundingClientRect();
    const h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return r.width>0&&r.height>0&&(el===h||el.contains(h));
   });
   const bounds=(sel)=>screen.locator(sel).evaluate(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom];});
   const columns=loc=>loc.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
   const orig=await actual();
   const wgrid=screen.locator('.iw-wgrid:not(.iw-cosmetic-grid)');
   const pageState=()=>wgrid.locator('.iw-wcard:visible').evaluateAll(e=>e.map(n=>n.dataset.id));
   const goGear=async (cat,n)=>{
    const dock=byId('eq-'+cat);
    assert(await hit(dock),cat+' dock reachable');
    await click(dock);
    await screen.locator('.iw-cosmetic-grid').waitFor();
    assert.equal(await screen.locator('.iw-cosmetic-grid button').count(),n);
    assert.equal(await columns(screen.locator('.iw-cosmetic-grid')),4);
    assert(await wgrid.isHidden(),'weapon focus targets hidden while browsing gear');
    assert.equal(await screen.locator('.iw-cosmetic-grid canvas,.iw-cosmetic-preview canvas').count(),0);
    assert.equal(await screen.locator('.iw-loadout__hero:visible').count(),0);
   };
   await screen.locator('.iw-wcard:visible').last().waitFor();
   assert.equal(await columns(wgrid),4,'both devices use four weapon columns');
   assert.equal((await pageState()).length,12,'both devices use twelve visible weapon packs');
   if(missingReference) {
    await page.waitForFunction(()=>{const hero=document.querySelector('.iw-loadout__hero');return !!hero&&!hero.dataset.weapon;},null,{timeout:45000});
    assert.deepEqual(modelResponses,[404],'exact selected pack was requested and failed');
    assert.equal(await screen.locator('.iw-loadout__hero canvas').count(),0,'no stock character on missing assets');
    assert.equal(await screen.locator('.iw-lchip .iw-portrait canvas').count(),0,'no stock portrait in character card');
    await capture('missing-reference');
    row.checks.push({kind:'missing-reference-no-substitute',asset:modelAsset,status:404});
    row.status='passed'; continue;
   }
   if(component||!fixture){
    await page.waitForFunction(()=>!!document.querySelector('.iw-loadout__hero canvas'),null,{timeout:45000});
    assert(modelResponses.includes(200),'real build must actually request the selected reference pack');
    row.checks.push({kind:'exact-reference-asset-confirmed',asset:modelAsset,status:200});
   }
   assert(gearRequests.every(url => /\/(?:c00|s00)\.png$/.test(url)), 'weapon view does not request the gear catalogue; only current gear dock photos are mounted');
   const preview=screen.locator('.iw-cosmetic-preview-art');
   const showPhoto=async file=>{
    const img=preview.locator('img.iw-gear-photo');
    await img.waitFor();
    const image = await img.evaluate(async el=>{
     await el.decode();
     return {path:new URL(el.currentSrc).pathname,width:el.naturalWidth,height:el.naturalHeight,loading:el.loading};
    });
    const previewPath=await page.evaluate(name=>new URL('assets/gp/'+name, document.baseURI).pathname,file);
    assert.deepEqual(image,{path:previewPath,width:320,height:320,loading:'eager'}, 'display exact static preview '+file);
   };
   await capture('weapons');
   const next=screen.locator('.iw-wboard__flip.is-next');
   assert(await hit(next),'paging arrow reachable');
   const first=await pageState();await click(next);assert.notDeepEqual(await pageState(),first);
   const page2=await pageState();stage('weapon layout and paging');
   await goGear('head',12);
   assert.equal(await preview.locator('svg').count(),1,'no-gear retains crossed glyph');
   assert.equal(await preview.locator('img').count(),0,'no image for no-gear');
   assert.equal(await screen.locator('.iw-cosmetic-grid img.iw-gear-photo[loading="lazy"]').count(),11);
   const gridBox=await bounds('.iw-cosmetic-grid'), artBox=await bounds('.iw-cosmetic-preview');
   if(config.viewport.width>config.viewport.height) assert(artBox[0]>=gridBox[2]-1,'gear preview stays to right of packs');
   else assert(artBox[3]<=gridBox[1]+1,'portrait photo stays above, not over, the packs');
   const probe=byId('cosmetic-head-1');
   assert(await hit(probe),'gear pack reachable');
   await click(probe);await click(probe);
   await showPhoto('h01.png');
   assert.deepEqual(await actual(),orig,'preview and repeated tap do not change any persisted state');
   assert.equal(await probe.getAttribute('aria-pressed'),'true');
   assert(await byId('cosmetic-head-0').evaluate(n=>n.classList.contains('is-equipped')));
   assert(await hit(byId('cosmetic-equip')),'confirm button reachable');
   await capture('hat');
   await click(byId('cosmetic-equip'));assert.equal((await actual()).saved.hat,1);
   if(fixture)assert.equal((await actual()).saves,1);
   assert(await byId('cosmetic-abilities').isVisible());
   await click(byId('cosmetic-abilities'));
   assert(await screen.locator('details.s3-gear').evaluate(e=>e.open),'gear power still opens separately');
   await click(screen.locator('details.s3-gear summary').first());
   assert(!await screen.locator('details.s3-gear').evaluate(e=>e.open),'powers close from inside the panel');
   assert(await screen.locator('.iw-cosmetic-grid').isVisible(),'closing powers returns to gear');
   await goGear('clothes',10);
   await click(byId('cosmetic-clothes-1'));
   await showPhoto('c01.png');
   assert.equal((await actual()).saved.outfit,0);
   await click(byId('cosmetic-equip'));assert.equal((await actual()).saved.outfit,1);
   await goGear('shoes',10);
   assert(await byId('cosmetic-shoes-1').evaluate(n=>n.classList.contains('is-equipped')),'clothes and shoes reflect the same outfit');
   await click(byId('cosmetic-shoes-2'));
   await showPhoto('s02.png');
   await capture('shoes');
   await click(screen.locator('.iw-backbtn').first());
   assert.equal((await actual()).saved.outfit,1,'back discards the shoes preview');
   assert.deepEqual(await pageState(),page2,'returns to the previously open weapon page');
   assert.equal((await actual()).weapon,orig.weapon,'no weapon equip from gear actions');
   if(fixture)assert.equal((await actual()).saves,2);
   row.checks.push({kind:'weapon-page-gear-preview-explicit-save-linked-outfit-and-return',gridBox,artBox});
   await click(screen.locator('.iw-backbtn').first());await waitScreen('main');
   await page.waitForFunction(()=>performance.now()-lockerGearG.game.menus._shownAt>=220);
   if(fixture)await page.evaluate(()=>{const m=lockerGearG.game.menus;m.wipe.cancel();m.show('locker',{wipe:false,push:true,force:true});});
   else await click(active().locator('[data-id="locker"]').first());
   await waitScreen('locker');
   assert.equal(await active().locator('[data-id="ltab-hat"],[data-id="ltab-outfit"]').count(),0);
   assert(await active().locator('[data-id="ltab-hair"]').isVisible());
   assert(await active().locator('[data-id="ltab-face"]').isVisible());
   assert.equal(await page.evaluate(()=>lockerGearG.game.showcase.mode),'locker');
   assert.equal((await actual()).saved.hat,1);
   assert.equal((await actual()).saved.outfit,1);
   row.checks.push({kind:'locker-only-character-3d'});
   assert.deepEqual(row.errors,[],'browser runtime errors');row.status='passed';
  }catch(e){row.status='failed';row.error=e.stack||String(e);try{await page.screenshot({path:path.join(evidence,name+'-failed.png')});}catch{};}
  finally{await ctx.close();write();console.log(name,row.status,row.error||'');}
 }
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));write();}
assert(report.cases.length>0&&report.cases.every(c=>c.status==='passed'),'not every real-game locker case passed');
