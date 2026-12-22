#!/usr/bin/env node
// Focused acceptance of production gear-panel DOM + installed runtime + CSS.
// The normal Menus entry is exercised with the repository's offline MockNet
// session. Real-device and live-match claims are deliberately outside scope.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium, webkit, devices} from 'playwright';
import {createResponsiveAssetServer} from './lib/inkwave-responsive-server.mjs';
import {responsiveAnimationsSettled} from './lib/inkwave-responsive-animation-settle.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const source = path.resolve(arg('--source') ?? path.join(root, '_site'));
const evidence = path.resolve(arg('--evidence-dir') ?? path.join(root, '.ci-scratch/gear-ui-browser'));
const engineName = arg('--engine') ?? 'chromium';
const selected = (arg('--cases') ?? '').split(',').filter(Boolean);
const abilityOnly=process.argv.includes('--ability-only');
const engine = {chromium, webkit}[engineName];
assert(engine, 'engine must be chromium or webkit');
fs.mkdirSync(evidence, {recursive:true});
const needed = [
  'styles/ui.css','styles/mobile.css','src/ui/menus.js',
  'patches/splatoon3/ui.css','patches/splatoon3/runtime/install.mjs',
  'patches/splatoon3/runtime/gear.mjs','patches/splatoon3/runtime/gear-layout.mjs',
  'patches/splatoon3/runtime/gear-interaction.mjs','patches/splatoon3/runtime/gear-ui-details.mjs',
  'patches/splatoon3/runtime/gear-ability-icon.mjs','patches/splatoon3/profile.json',
];
const sha = file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
for (const file of needed) assert(fs.statSync(path.join(source,file)).isFile(), 'missing built input: '+file);
const manifestFile=path.join(source,'inkwave-build.json');
const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
const artifacts=Object.fromEntries(needed.map(file=>[file,sha(path.join(source,file))]));
for (const [file,digest] of Object.entries(artifacts)) assert.equal(manifest.artifacts[file],digest,'built-source artifact hash: '+file);

const html = `<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="stylesheet" href="/styles/ui.css"><link rel="stylesheet" href="/styles/mobile.css"><link rel="stylesheet" href="/patches/splatoon3/ui.css">
<style>html,body{margin:0;overflow:hidden;background:#0d1020;touch-action:none}#ui-root{position:fixed;inset:0}</style>
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/jsm/"}}</script>
<div id="ui-root"></div><script type="module">
import {Menus} from '/src/ui/menus.js';
import {G} from '/src/core/ctx.js';
import {MockNet} from '/src/net/mock.js';
import {DEFAULT_SETTINGS} from '/src/config.js';
import {install} from '/patches/splatoon3/runtime/install.mjs';
import {readLoadout,abilityPoints} from '/patches/splatoon3/runtime/gear.mjs';
const response=await fetch('/patches/splatoon3/profile.json');
if(!response.ok)throw new Error('Published profile unavailable');
install(await response.json());
let settings={...DEFAULT_SETTINGS},profile={name:'Test Squidkid',level:5,xp:1200},loadout={weapon:'shooter'};
G.settings=settings;G.net=new MockNet();window.G=G;
window.menuState=()=>({settings,profile,loadout});
window.gearRuntimeState=()=>({loadout:readLoadout(),points:abilityPoints(readLoadout())});
window.continuationCalls=[];
window.menus=new Menus(document.getElementById('ui-root'),{
 getSettings:()=>settings,setSetting:(k,v)=>settings[k]=v,
 setSettings:v=>{settings={...v};G.settings=settings},
 getProfile:()=>profile,setProfile:v=>Object.assign(profile,v),
 setProfileName:v=>profile.name=v,setProfileStyle:v=>profile.style={...v},
 getLoadout:()=>loadout,setLoadout:v=>Object.assign(loadout,v),
 prepareMatch:()=>window.continuationCalls.push('prepare'),
 rematch:()=>window.continuationCalls.push('rematch'),
});
window.addEventListener('keydown',e=>{if(menus.handleKey(e)&&document.activeElement?.tagName!=='INPUT')e.preventDefault()});
window.menuReady=true;
</script></html>`;
const server = createResponsiveAssetServer({source,html});
await new Promise((resolve,reject)=> {server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const url='http://127.0.0.1:'+server.address().port+'/__menus?netmock=1&mockauto=0&mocklat=0&news=0';
const configs = [
 ['phone-portrait',{...devices['iPhone 13'],viewport:{width:390,height:844}}],
 ['phone-landscape',{...devices['iPhone 13 landscape'],viewport:{width:844,height:390}}],
 ['small-phone',{...devices['iPhone SE'],viewport:{width:320,height:568}}],
 ['tablet-portrait',{...devices['iPad Mini'],viewport:{width:768,height:1024}}],
 ['tablet-landscape',{...devices['iPad Mini landscape'],viewport:{width:1024,height:768}}],
 ['tablet-split',{...devices['iPad Mini'],viewport:{width:507,height:768}}],
 ['desktop',{viewport:{width:1440,height:900},hasTouch:false}],
];
for (const name of selected) assert(configs.some(([n])=>name===n), 'unknown case: '+name);
const report={kind:'production-gear-ui-offline-session',source,engine:engineName,
 reference:'https://www.nintendo.com/jp/games/feature/splatoonqa/battle/setgear/index.html',
 realDeviceVerified:false,liveMatchVerified:false,scope:abilityOnly?'ability-and-loadout':'ability-and-cosmetics',
 build:{inputHash:manifest.inputHash,contentHash:manifest.contentHash,manifestSha256:sha(manifestFile),artifacts},cases:[],status:'running'};
const file=path.join(evidence,'gear-ui-result.json');
const write=()=>fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
let browser;
try {
 browser=await engine.launch({headless:true,...(engineName==='chromium'?{args:['--no-sandbox','--disable-dev-shm-usage'],...(arg('--browser')?{executablePath:arg('--browser')}:{})}:{})});
 report.browserVersion=browser.version();
 for(const [name,config] of (selected.length?selected.map(name=>configs.find(([key])=>key===name)):configs)){
  const row={name,viewport:config.viewport,touch:!!config.hasTouch,status:'running',errors:[],geometry:[],checks:[]};
  report.cases.push(row);write();
  const context=await browser.newContext({...config,reducedMotion:'reduce'});
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  // Count only real canonical storage writes; observation preserves the
  // original call, receiver, return value and thrown errors.
  await page.addInitScript(()=>{
   window.gearWrites=[];
   const original=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){
    const result=Reflect.apply(original,this,arguments);
    if(key==='inkwave.splatoon3.gear.v1')gearWrites.push(String(value));
    return result;
   };
  });
  const writeCount=()=>page.evaluate(()=>gearWrites.length);
  const panel=()=>page.locator('.iw-screen:not(.is-leaving) details.s3-gear');
  const summary=()=>panel().locator('summary').first();
  const board=()=>page.locator('.iw-loadout.has-board:not(.is-leaving)');
  const cosmetic=id=>board().locator('[data-id="'+id+'"]');
  const migrated=async()=>await cosmetic('cosmetic-abilities').count()>0;
  const leaveCosmetic=async()=> {
   if (await migrated() && await board().evaluate(el=>el.classList.contains('is-gear-board'))) await action(cosmetic('eq-main'),'return to weapons');
  };
  const tabs=()=>panel().locator('.s3-gear__tab');
  const fields=()=>panel().locator('fieldset:not(.s3-catalogue)');
  const field=piece=>fields().nth(piece);
  const slot=(piece,index)=>field(piece).locator('select').nth(index);
  const candidate=id=>panel().locator('.s3-gear__choice[data-ability="'+id+'"]');
  const confirm=()=>panel().locator('.s3-gear__confirm');
  const readStorage=()=>page.evaluate(()=>localStorage.getItem('inkwave.splatoon3.gear.v1'));
  const stored=async()=>JSON.parse(await readStorage());
  const runtime=()=>page.evaluate(()=>gearRuntimeState());
  const settle=()=>page.waitForFunction(responsiveAnimationsSettled, null, {timeout:12000});
  const show=async name=>{await page.evaluate(name=>{menus.wipe.cancel();menus.show(name,{wipe:false,light:false,force:true});},name);await settle();};
  const action=async(locator,label,{large=false}={})=>{
   assert.equal(await locator.count(),1,label+': unique target required');
   await locator.scrollIntoViewIfNeeded();
   const r=await locator.evaluate(el=>{const b=el.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height,vw:innerWidth,vh:innerHeight};});
   assert(r.width>0&&r.height>0&&r.left>=-1&&r.right<=r.vw+1,label+': target overflows '+JSON.stringify(r));
   if(large&&config.hasTouch) assert(r.width>=43&&r.height>=43,label+': touch target smaller than 43px '+JSON.stringify(r));
   row.geometry.push({label,...r});
   // Real Playwright hit-testing. No forced DOM event dispatch for user actions.
   if(config.hasTouch)await locator.tap();else await locator.click();
  };
  const check=(label)=>row.checks.push(label);
  const openGear=async label=>{
   if(await panel().evaluate(el=>el.open))return;
   const piece=Number(await panel().locator('.s3-gear__workspace').getAttribute('data-piece'));
   const card=page.locator('.iw-screen:not(.is-leaving) .iw-eqcard.is-'+['head','clothes','shoes'][piece]);
   if(await migrated()){
    if(!await card.evaluate(el=>el.classList.contains('is-cosmetic-active'))) await action(card,label+' catalogue',{large:true});
    await action(cosmetic('cosmetic-abilities'),label,{large:true});
   } else await action(await card.isVisible()?card:summary(),label,{large:true});
  };
  const boot=async()=>{await page.goto(url);await page.waitForFunction(()=>window.menuReady);await page.evaluate(()=>document.fonts.ready);};
  const enter=async()=>{
   await show('setup');
   await action(page.locator('.iw-screen:not(.is-leaving) .iw-ss__foot [data-id="weapon"]'),'setup to loadout',{large:true});
   await page.waitForFunction(()=>menus.current==='loadout');await settle();
   assert.equal(await panel().count(),1,'one live gear owner');
   await openGear('open gear');
   assert(await panel().evaluate(el=>el.open),'gear panel open');
   assert.equal(await tabs().count(),3);
   assert.deepEqual(await tabs().evaluateAll(xs=>xs.map(x=>x.dataset.piece)),['0','1','2']);
   assert.equal(await fields().count(),3);
   assert.equal(await fields().locator('select').count(),12,'three pieces × four native controls retained');
  };
  const switchPiece=async piece=>{
   const tab=panel().locator('.s3-gear__tab[data-piece="'+piece+'"]');
   assert.match(await tab.textContent(),new RegExp(['アタマ','フク','クツ'][piece]));
   await action(tab,'switch '+piece,{large:true});
   assert.equal(await tab.getAttribute('aria-selected'),'true','active category is announced');
   assert(await field(piece).isVisible(),'active gear piece must be visible');
   for(const i of [0,1,2].filter(i=>i!==piece))assert(!await field(i).isVisible(),'inactive pieces excluded from layout');
  };
  const chooseSlot=async(piece,index)=>{
   const control=panel().locator('.s3-gear-detail-card__slot[data-gear-slot="'+index+'"]');
   await action(control,'slot '+piece+'/'+index,{large:true});
   assert.equal(await panel().locator('.s3-gear-detail-card__slot[data-gear-slot="'+index+'"]').getAttribute('aria-pressed'),'true','detail card marks active slot');
   assert(await slot(piece,index).evaluate(el=>el.closest('label').classList.contains('is-active-slot')),'native slot active');
  };
  const choose=async(piece,index,id)=>{
   const before=await readStorage(), previous=await slot(piece,index).inputValue();
   const writes=await writeCount();
   const expectedName=await slot(piece,index).locator('option[value="'+id+'"]').textContent();
   assert.notEqual(previous,id,'test requires a changed ability');
   await action(candidate(id),'preview '+id,{large:true});
   assert(await candidate(id).evaluate(el=>el.classList.contains('is-preview')),'preview marker');
   assert.equal(await readStorage(),before,'preview must not write equipped storage');
   assert.equal(await writeCount(),writes,'preview must not call storage owner');
   assert.equal(await slot(piece,index).inputValue(),previous,'preview must not change native select');
   assert.equal((await panel().locator('.s3-gear__detail-name').textContent()).trim(),expectedName.trim(),'preview detail uses canonical ability name');
   assert.match(await panel().locator('.s3-gear__detail-ap').textContent(),/候補（未装備）/,'candidate must clearly be marked not equipped');
   await action(confirm(),'confirm '+id,{large:true});
   assert.equal(await writeCount(),writes+1,'one confirmation produces exactly one canonical save');
   assert.equal(await slot(piece,index).inputValue(),id,'confirmation updates original select owner');
   const saved=await stored();
   assert.equal(index===0?saved[piece].main:saved[piece].subs[index-1],id,'confirmation updates correct saved piece/slot');
   assert(await candidate(id).evaluate(el=>el.classList.contains('is-equipped')),'confirmed equipment marker');
   assert.match(await panel().locator('.s3-gear__detail-ap').textContent(),/装備中/,'confirmed detail indicates equipment');
  };
  const screenshot=async label=>page.screenshot({path:path.join(evidence,engineName+'-'+name+'-'+label+'.png')});
  try{
   await boot();await enter();check('normal loadout entry; one gear owner; all 12 controls');
   if(config.hasTouch&&config.viewport.height>config.viewport.width){
    // Opening by touch is the player's gesture; the updated portrait menu
    // should reveal the new workspace without an extra manual scroll.
    await page.waitForFunction(()=>{
     const root=document.querySelector('.iw-screen:not(.is-leaving) .s3-gear__workspace');
     return root&&[...root.querySelectorAll('.s3-gear__choice')].some(el=>{
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      return r.width>0&&r.height>0&&x>=0&&x<innerWidth&&y>=0&&y<innerHeight&&el.contains(document.elementFromPoint(x,y));
     });
    },null,{timeout:5000});
    check('portrait opening gesture reveals a usable gear candidate');
   }
   await screenshot('opened');
   if(config.viewport.width>=700&&config.viewport.width>config.viewport.height){
    const workbench=panel().locator('.s3-gear__workbench');
    // Position the real workspace in its scroll owner, then hit-test one
    // actual candidate/slot control and all category buttons at the same
    // viewport position. This detects clipping/overlays without mistaking a
    // zero-height fixed-position body for the scroll viewport.
    await workbench.evaluate(el=>el.closest('.s3-gear__workspace').scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
    await settle();
    const layout=await workbench.evaluate(el=>{
     const rect=node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
     const hittable=node=>{
      const r=rect(node),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
      let opacity=1,visible=true;
      for(let p=node;p;p=p.parentElement){
       const s=getComputedStyle(p);opacity*=Number(s.opacity);
       if(s.display==='none'||s.visibility!=='visible')visible=false;
      }
      const within=x>=0&&x<innerWidth&&y>=0&&y<innerHeight;
      const target=within?document.elementFromPoint(x,y):null;
      return {id:node.dataset.id??node.dataset.ability??node.dataset.piece??node.dataset.gearSlot??null,
       rect:r,center:[x,y],opacity,hit:!!(visible&&opacity>.9&&target&&node.contains(target))};
     };
     const root=el.closest('.s3-gear__workspace');
     return {shelf:rect(el.querySelector('.s3-gear__shelf')),detail:rect(el.querySelector('.s3-gear__detail')),
      dock:rect(root.querySelector('.s3-gear__tabs')),columns:getComputedStyle(el).gridTemplateColumns,
      candidates:[...el.querySelectorAll('.s3-gear__choice')].map(hittable),
      detailSlots:[...el.querySelectorAll('.s3-gear-detail-card__slot')].map(hittable),
      parts:[...root.querySelectorAll('.s3-gear__tab')].map(hittable)};
    });
    row.landscapeLayout=layout;
    assert(layout.shelf.right<=layout.detail.left+1&&Math.abs(layout.shelf.top-layout.detail.top)<=2,
     'landscape reference requires side-by-side ability shelf and detail: '+JSON.stringify(layout));
    assert(layout.candidates.some(x=>x.hit)&&layout.detailSlots.some(x=>x.hit)&&layout.parts.length===3&&layout.parts.every(x=>x.hit),
     'landscape candidate, detail slot and three part tabs must be simultaneously hittable without overlap or transparency: '+JSON.stringify(layout));
    await screenshot('landscape-two-column');
    check('landscape reference keeps side-by-side and simultaneously hittable shelf, detail and all three parts');
   }
   await switchPiece(0);await chooseSlot(0,0);
   const badMarkers=await panel().locator('.s3-gear__choice-icon,.s3-gear__tab-power').evaluateAll(xs=>xs.filter(el=>el.clientWidth>0 && (el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1)).map(el=>({ability:el.dataset.ability,text:el.textContent,width:el.clientWidth,textWidth:el.scrollWidth,height:el.clientHeight,textHeight:el.scrollHeight})));
   assert.deepEqual(badMarkers,[],'compact circular ability markers must fit');
   check('ability badge labels fit their disks');
   if(config.hasTouch&&engineName==='chromium'){
    const list=panel().locator('.s3-gear__choices');
    await list.scrollIntoViewIfNeeded();await list.evaluate(el=>{el.scrollTop=0;});
    const geometry=await list.evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:Math.max(0,r.top),bottom:Math.min(innerHeight,r.bottom),overflow:el.scrollHeight-el.clientHeight};});
    if(geometry.overflow>4){
     const x=(geometry.left+geometry.right)/2,from=geometry.bottom-12,to=geometry.top+12;
     assert(from-to>=50,'scrollable shelf must expose enough touch travel: '+JSON.stringify(geometry));
     const before=await readStorage(),writes=await writeCount();
     const session=await context.newCDPSession(page);
     try{
      await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:from}]});
      for(let i=1;i<=8;i++){
       await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:from+(to-from)*i/8}]});
       await page.waitForTimeout(18);
      }
      await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.waitForFunction(()=>document.querySelector('.iw-screen:not(.is-leaving) .s3-gear__choices').scrollTop>4);
     }finally{await session.detach();}
     assert.equal(await readStorage(),before,'swiping candidate shelf must not equip gear');
     assert.equal(await writeCount(),writes,'swipe must not call storage owner');
     assert(await confirm().isDisabled(),'swipe must not arm a candidate');
     assert.equal(await panel().locator('.s3-gear__choice.is-preview').count(),0,'swipe must not leave preview');
     await list.evaluate(el=>{el.scrollTop=0;});
     check('real Chromium touch swipe scrolls overflowing ability shelf without equipping');
    }else check('all ability candidates fit without scroll');
   }
   assert.equal(await candidate('comeback').count(),1,'head-main exclusive available');
   assert.equal(await candidate('stealthJump').count(),0,'shoes exclusive filtered on head');
   await choose(0,0,'runSpeed');await screenshot('head');
   await chooseSlot(0,1);assert.equal(await candidate('comeback').count(),0,'head exclusive filtered on sub');
   await choose(0,1,'inkSaverMain');
   // Explicit cancellation and changing tabs both discard an uncommitted preview.
   const preSwitch=await readStorage();
   const preSwitchWrites=await writeCount();
   await action(candidate('swimSpeed'),'preview before slot change',{large:true});
   await chooseSlot(0,2);
   assert.equal(await readStorage(),preSwitch,'slot change discards pending candidate');
   assert(await confirm().isDisabled(),'slot change clears confirmation');
   await chooseSlot(0,1);
   await action(candidate('swimSpeed'),'cancelled preview',{large:true});
   await action(panel().locator('.s3-gear__cancel'),'cancel preview',{large:true});
   assert.equal(await readStorage(),preSwitch,'cancel must not save');
   assert.equal(await slot(0,1).inputValue(),'inkSaverMain','cancel must leave actual slot unchanged');
   assert(await confirm().isDisabled(),'cancel clears confirmation');
   await action(candidate('swimSpeed'),'preview before folding',{large:true});
   await action(summary(),'fold preview',{large:true});
   assert(!await panel().evaluate(el=>el.open),'gear fold closes owner');
   await page.waitForFunction(()=>document.querySelector('.iw-screen:not(.is-leaving) details.s3-gear .s3-gear__confirm')?.disabled);
   await openGear('reopen folded preview');
   assert.equal(await readStorage(),preSwitch,'folded preview cannot save');
   assert(await confirm().isDisabled(),'reopening does not retain stale preview');
   assert.equal(await panel().locator('.s3-gear__choice.is-preview').count(),0);
   await action(candidate('swimSpeed'),'uncommitted preview',{large:true});
   await switchPiece(1);assert.equal(await readStorage(),preSwitch,'category change discards unconfirmed edit');
   assert.equal(await writeCount(),preSwitchWrites,'all cancellation paths avoid storage writes');
   await chooseSlot(1,0);
   assert.equal(await candidate('abilityDoubler').count(),1,'clothing-main ability available');
   await choose(1,0,'abilityDoubler');
   assert.equal((await stored())[1].item,'splatfestTee','doubler retains canonical item');
   await chooseSlot(1,1);
   assert.equal(await candidate('abilityDoubler').count(),0,'doubler not available in sub');
   await choose(1,1,'swimSpeed');await screenshot('clothing');
   await switchPiece(2);await chooseSlot(2,0);
   assert.equal(await candidate('comeback').count(),0,'head exclusive filtered on shoes');
   await choose(2,0,'stealthJump');await screenshot('shoes');
   check('tab/slot filtering and preview-confirm, no preview mutation');
   const expected=[{main:'runSpeed',subs:['inkSaverMain','none','none']},{item:'splatfestTee',main:'abilityDoubler',subs:['swimSpeed','none','none']},{main:'stealthJump',subs:['none','none','none']}];
   assert.deepEqual(await stored(),expected);
   assert.deepEqual(await runtime(),{loadout:expected,points:{runSpeed:10,inkSaverMain:3,swimSpeed:6,stealthJump:10}});
   check('installed runtime reads canonical stored equipment and AP including doubled sub');
   await action(summary(),'close gear',{large:true});assert(!await panel().evaluate(el=>el.open),'summary collapses gear');
   const movedCosmetics=await migrated();
   await leaveCosmetic();
   const appearance=page.locator('.iw-screen:not(.is-leaving) .iw-loadout__look button');
   await action(appearance,'appearance entry',{large:true});await page.waitForFunction(()=>menus.current==='locker');
   await settle();
   if(movedCosmetics){
    assert.equal(await page.locator('.iw-locker [data-id="ltab-hat"],.iw-locker [data-id="ltab-outfit"]').count(),0);
    check('cosmetics live on the equipment board, not in the character locker');
   }else if(!abilityOnly){
    const cosmeticIDs={};
    for(const [tab,slotName] of [['ltab-hat','hat'],['ltab-outfit','outfit']]){
     await action(page.locator('.iw-locker [data-id="'+tab+'"]'),'locker '+slotName,{large:true});
     const card=page.locator('.iw-locker .iw-lgear-card:not(.is-on)').last();
     const id=await card.getAttribute('data-id');
     assert(id,'locker candidate ID');
     const before=await page.evaluate(()=>JSON.stringify(menuState().profile.style??null));
     await action(card,'locker candidate '+slotName,{large:true});
     const actual=page.locator('.iw-locker .iw-lgear-card[data-id="'+id+'"]');
     if(config.hasTouch){
      assert(!await actual.evaluate(el=>el.classList.contains('is-on')),'one touch only previews cosmetic gear');
      assert.equal(await page.evaluate(()=>JSON.stringify(menuState().profile.style??null)),before,'cosmetic preview must not save');
      await action(page.locator('.iw-locker .iw-lgear-equip'),'equip '+slotName,{large:true});
     }
     assert(await actual.evaluate(el=>el.classList.contains('is-on')),'cosmetic equipment marker');
     assert.notEqual(await page.evaluate(()=>JSON.stringify(menuState().profile.style??null)),before,'cosmetic confirm changed owned style');
     cosmeticIDs[slotName]=id;
     await screenshot('locker-'+slotName);
    }
    const cosmeticStyle=await page.evaluate(()=>menuState().profile.style);
    await show('setup');await enter();
    assert.equal(await panel().locator('.s3-gear__workspace').getAttribute('data-piece'),'2','gear category persists across same-session screen replacement');
    await action(summary(),'close gear for locker roundtrip',{large:true});
    await action(appearance,'reopen locker',{large:true});await page.waitForFunction(()=>menus.current==='locker');await settle();
    for(const [tab,slotName] of [['ltab-hat','hat'],['ltab-outfit','outfit']]){
     await action(page.locator('.iw-locker [data-id="'+tab+'"]'),'revisit '+slotName,{large:true});
     assert(await page.locator('.iw-locker .iw-lgear-card[data-id="'+cosmeticIDs[slotName]+'"]').evaluate(el=>el.classList.contains('is-on')),'equipped cosmetic remains after screen replacement');
    }
    assert.deepEqual(await page.evaluate(()=>menuState().profile.style),cosmeticStyle);
    check('physical gear previews do not save on first touch; confirmed clothing/headwear survive screen replacement');
   }else{
    check('appearance route reached; dedicated cosmetic check is separate in ability-only scope');
   }
   await show('setup');await enter();
   assert.equal(await panel().locator('.s3-gear__workspace').getAttribute('data-piece'),'2','gear category persists across same-session screen replacement');
   assert.deepEqual(await runtime(),{loadout:expected,points:{runSpeed:10,inkSaverMain:3,swimSpeed:6,stealthJump:10}});
   assert.equal(await slot(0,0).inputValue(),'runSpeed');
   assert.equal(await slot(1,1).inputValue(),'swimSpeed');
   assert.equal(await slot(2,0).inputValue(),'stealthJump');
   await page.reload();await page.waitForFunction(()=>window.menuReady);await enter();
   assert.deepEqual(await runtime(),{loadout:expected,points:{runSpeed:10,inkSaverMain:3,swimSpeed:6,stealthJump:10}});
   assert.equal(await slot(0,0).inputValue(),'runSpeed');
   assert.equal(await slot(1,1).inputValue(),'swimSpeed');
   assert.equal(await slot(2,0).inputValue(),'stealthJump');
   check('equipment persists across screen replacement and full page reload');
   // Result continuation must use the same gear owner. A closed preview or
   // return to results cannot start a match, only the explicit continue action.
   await page.evaluate(()=>{menus.showResults(menus._demoResults());menus.wipe.cancel();menus.show('results',{force:true,wipe:false});});
   await settle();
   await action(page.locator('.iw-screen:not(.is-leaving) .iw-res__title'),'reveal result continuation');
   await settle();
   await action(page.locator('[data-id="change-gear-continue"]'),'change gear after results',{large:true});
   await page.waitForFunction(()=>menus.current==='loadout');await settle();
   assert.equal(await panel().count(),1,'continuation uses one gear owner');
   await openGear('open continuation gear');
   await switchPiece(2);await chooseSlot(2,1);
   assert.equal(await candidate('swimSpeed').count(),1);
   const continuationBefore=await readStorage();
   await action(candidate('swimSpeed'),'continuation preview',{large:true});
   assert.equal(await readStorage(),continuationBefore);
   await action(candidate('swimSpeed'),'continuation second tap confirms',{large:true});
   assert.equal((await stored())[2].subs[0],'swimSpeed');
   assert.deepEqual(await page.evaluate(()=>continuationCalls),[],'changing gear cannot launch a match');
   await action(summary(),'close continuation gear',{large:true});await leaveCosmetic();
   await action(page.locator('[data-id="continue-with-gear"]'),'continue with saved gear',{large:true});
   assert.deepEqual(await page.evaluate(()=>continuationCalls),['prepare','rematch']);
   check('continuation gear save and explicit start');
   assert.deepEqual(errors,[],'no page errors');
   row.status='passed';
  }catch(error){
   row.status='failed';row.errors.push(error.stack??String(error),...errors);
   await screenshot('failure').catch(()=>{});
  }finally{await context.close();write();}
  console.log(name+': '+row.status, row.status==='failed'?row.errors[0]:'');
 }
 report.status=report.cases.length===(selected.length||configs.length)&&report.cases.every(c=>c.status==='passed')?'passed':'failed';
}finally{
 if(browser)await browser.close();
 await new Promise(resolve=>server.close(resolve));write();
}
console.log(JSON.stringify({status:report.status,cases:report.cases.map(c=>({name:c.name,status:c.status})),report:file}));
if(report.status!=='passed')process.exitCode=1;
