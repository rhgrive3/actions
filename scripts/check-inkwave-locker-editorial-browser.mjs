#!/usr/bin/env node
// Uses a built Menus + Showcase component, local picture assets only, no audio.
// Same initial state/camera time for the old/new screenshots.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {chromium,devices} from 'playwright';
const [site,shots,chrome]=process.argv.slice(2);
const root=path.resolve(site||'_site'), out=path.resolve(shots||'.ci-scratch/locker-editorial');
const files=JSON.parse(fs.readFileSync(path.join(root,'inkwave-build.json'))).artifacts;
for(const rel of ['src/ui/menus.js','src/game/showcase.js','src/game/character.js','styles/ui.css','styles/mobile.css'])
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,rel))).digest('hex'),files[rel],rel);
fs.mkdirSync(out,{recursive:true});
const html=`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/styles/ui.css"><link rel="stylesheet" href="/styles/mobile.css"><link rel="stylesheet" href="/patches/splatoon3/ui.css">
<style>html,body{margin:0;overflow:hidden;background:#151822}#ui-root{position:fixed;inset:0}</style>
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/jsm/"}}</script>
<body><div id="ui-root"></div>
<script type="module">
import * as THREE from "three";
import { Menus } from '/src/ui/menus.js';
import { G } from '/src/core/ctx.js';
import { MockNet } from '/src/net/mock.js';
import { DEFAULT_SETTINGS } from '/src/config.js';
import { install } from '/patches/splatoon3/runtime/install.mjs';
import { Showcase } from '/src/game/showcase.js';
import { Character } from '/src/game/character.js';
import { renderLockerStage } from '/patches/local-quality/locker-stage.mjs';
import { installGameModelPack } from '/local-hair/game-models.mjs';
installGameModelPack();
install(await fetch('/patches/splatoon3/profile.json').then(r=>r.json()));
const settings={...DEFAULT_SETTINGS,quality:'low',lang:'ja',shadows:false,bloom:false,minimap:false};
const profile={name:'プレイヤー',level:1,weapon:'shooter',style:{species:'inkling',hair:2,referenceHair:'005',referenceHairSpecies:'inkling',referenceHairFallback:2,skin:0,eyes:0,brows:0,hat:0,outfit:0}};
const loadout={weapon:'shooter'};
const api={getSettings:()=>settings,getProfile:()=>profile,setProfileName:v=>profile.name=v,getLoadout:()=>loadout,setProfileStyle:v=>profile.style={...v}};
G.settings=settings;G.net=new MockNet();G.mode='menu';G.env={envMap:null};
G.renderer=new THREE.WebGLRenderer({alpha:true,preserveDrawingBuffer:true});
G.renderer.setPixelRatio(1);G.renderer.setSize(Math.min(800,innerWidth),Math.min(520,innerHeight),false);
G.renderer.domElement.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none';
document.body.prepend(G.renderer.domElement);
G.renderer.outputColorSpace=THREE.SRGBColorSpace;G.renderer.toneMapping=THREE.ACESFilmicToneMapping;G.renderer.toneMappingExposure=.94;
G.teamColors=[new THREE.Color('#a3e437'),new THREE.Color('#ad42df')];
const sc=new Showcase(G.renderer,Character);
G.game={profile,api,showcase:sc};G.game.menus=new Menus(document.querySelector('#ui-root'),api);
G.game.menus.show('main',{wipe:false});
setInterval(()=>{G.game.menus.update(1/60); if(sc.mode==='locker'&&!window.gate)sc.update(1/30);},36);
sc._warmup();
window.__seq={sc,profile,loadout,G,THREE};
window.draw=()=>renderLockerStage(G.game,G,1/30);
</script>`;
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.json':'application/json','.css':'text/css','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.svg':'image/svg+xml','.wasm':'application/wasm'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname==='/__locker'){res.writeHead(200,{'Content-Type':mime['.html']});return res.end(html);}
 const f=path.resolve(root,'.'+decodeURIComponent(url.pathname));
 if(!f.startsWith(root+path.sep)||/[/]audio[/].+\.(?:ogg|mp3|wav|opus|m4a)$|\.(?:ogg|mp3|wav|opus|m4a|flac|mp4|webm)$/i.test(f)||!fs.statSync(f,{throwIfNoEntry:false})?.isFile()){res.writeHead(404);return res.end();}
 res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream','Cache-Control':'public,max-age=600'});fs.createReadStream(f).pipe(res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const report={browser:browser.version(),realDevice:false,samples:[]};
const save=()=>fs.writeFileSync(path.join(out,'pose-browser.json'),JSON.stringify(report,null,2)+'\n');
try {
 for(const [viewport,options] of [
   ['phone',{...devices['iPhone 13 landscape'],viewport:{width:844,height:390},deviceScaleFactor:1}],
   ['desktop',{viewport:{width:1440,height:900},deviceScaleFactor:1}],
 ]){
  const context=await browser.newContext({...options,reducedMotion:'reduce'});
  try {
   const page=await context.newPage(), errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
   await page.goto('http://127.0.0.1:'+server.address().port+'/__locker',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.__seq&&performance.now()-__seq.G.game.menus._shownAt>=220);
   const target=id=>page.locator('.iw-screen:not(.is-leaving) [data-id="'+id+'"]');
   const choose=async id=>{const t=target(id);await t.scrollIntoViewIfNeeded();await (options.hasTouch?t.tap():t.click());};
   await choose('locker');console.log(viewport,'locker');
   for (const [species,slot] of [['inkling','005'],['octoling','006']]){
    if(species==='octoling'){await page.evaluate(()=>window.gate=false);await choose('lt-species-1');await choose('lt-hair-1');}
    await page.waitForFunction(async([species,slot])=>{
      const {sc}=__seq,c=sc.chars[0];
      if(sc.phase!=='pose'||sc.look||c?.style.species!==species||c.dance!=='locker_display'||c.wDance<.99||c.danceT<.8)return false;
      const m=await c._localOctolingHeadReady;return m?.slot===slot&&m.group.parent===c.bones.head;
    },[species,slot],{timeout:90000});
    console.log(viewport,species,'exact hair ready',slot);
    const compare=async (variant)=>page.evaluate((variant)=>{
      window.gate=true;
      const {sc,THREE,G}=__seq,c=sc.chars[0];
      c.setDance(variant==='prior'?'lobby_pose':variant==='relaxed'?'locker_idle':'locker_display');
      // Normal pose controller and IK; no custom transforms on the new pose.
      for(let i=0;i<24;i++)sc.update(1/30);
      sc.t=2.6;
      c.danceT=.7;
      draw();
      c.root.updateMatrixWorld(true);
      const y=node=>node.getWorldPosition(new THREE.Vector3()).y;
      const sample={variant,actors:sc.chars.length,dance:c.dance,slot:c.style.referenceHair,setWeapon:c.weaponKind,
        footDelta:Math.abs(y(c.bones.footL)-y(c.bones.footR)),ik:c.ikErr.slice(),
        viewport:[innerWidth,innerHeight],systemFrame:sc.phase};
      if(variant==='prior'){
        // The old character yaw was -.45 rather than -.30.
        c.root.rotation.y-=.15;sc.render();
      }
      return sample;
    },variant);
    for(const variant of ['prior','relaxed','editorial']){
      const s=await compare(variant);s.species=species;s.label=viewport;
      if(variant==='editorial'){
        assert(s.actors===1&&s.slot===slot&&s.dance==='locker_display'&&s.setWeapon==='shooter');
        assert(s.footDelta<.018,'both feet remain at the deck');
        assert(Math.max(...s.ik)<.025,'no unreachable hands/ankles');
      }
      report.samples.push(s); save();
      await page.screenshot({path:path.join(out,`${viewport}-${species}-${variant}.png`),animations:'disabled',timeout:120000});
      console.log(viewport,species,variant,s.footDelta,s.ik);
    }
   }
   assert.deepEqual(errors,[]);
  } finally {await context.close();}
 }
 report.status='passed';save();
} finally { await browser.close();server.close(); }
