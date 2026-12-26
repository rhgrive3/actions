import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {enterRangeFromMenu,rangeMenuControlReady} from '../lib/inkwave-range-menu-entry.mjs';
function fixture({trusted=true,wrongMode=false,denyAudio=false}={}){
 const calls=[],listeners=new Set(),root={inert:false,parentNode:null,contains:e=>e===control,opacity:1},control={parentElement:root,disabled:false,opacity:1,closest:s=>s==='[data-nav]'?control:null};
 const window={__inkwave:{menus:{current:'main',_scr:{name:'main',el:root}}},__G:{match:null}};
 const document={querySelectorAll:()=>[control],addEventListener(type,fn,capture){assert.equal(type,'click');assert.equal(capture,true);listeners.add(fn);},removeEventListener(type,fn){listeners.delete(fn);}};
 const run=(fn,arg)=>vm.runInNewContext('('+fn.toString()+')',{window,document,getComputedStyle:e=>({opacity:String(e.opacity)})})(arg);
 const page={async goto(url){calls.push(['goto',url]);},async evaluate(fn,arg){return run(fn,arg);},async waitForFunction(fn,arg,opts){assert(opts.timeout>0&&opts.timeout<=240000);assert(run(fn,arg),'normal menu/admission condition');},locator(selector){return Object.fromEntries(['click','tap'].map(kind=>[kind,async opts=>{
  assert(opts.timeout>0&&opts.timeout<=240000);calls.push([kind,selector]);
  const event={type:'click',isTrusted:trusted,target:{closest:s=>s===selector?{}:null}};
  for(const fn of [...listeners])fn(event);
  if(selector.endsWith('"play"]')){window.__inkwave.menus.current=wrongMode?'setup':'mode';window.__inkwave.menus._scr.name=window.__inkwave.menus.current;}
  else {assert.equal(window.__inkwave.menus.current,'mode');if(!denyAudio)window.__G.match={range:{},state:'playing'};}
 }]))}};
 return {page,calls,listeners};
}
for(const touch of [false,true])test('range uses actual '+(touch?'touch':'click')+' menu route and records trusted input',async()=>{
 const f=fixture(),r=await enterRangeFromMenu(f.page,'http://127.0.0.1:1234',{touch});
 assert.deepEqual(f.calls,[['goto','http://127.0.0.1:1234/?skipTitle'],[touch?'tap':'click','.iw-ui [data-id="play"]'],[touch?'tap':'click','.iw-ui [data-id="mode-range"]']]);
 assert.deepEqual(r.route,['main','mode','range']);assert.equal(r.gestures.length,2);assert(r.gestures.every(x=>x.trusted));assert.equal(f.listeners.size,0);
});
test('fresh mobile QA selects the real two-finger preset before tapping Play',async()=>{
 const f=fixture(),ordinary=f.page.locator;
 let open=true;
 f.page.locator=selector=>{
  if(selector!=='.iw-touch-preset'){
   assert.equal(open,false,'Play is blocked until the preset is picked');
   return ordinary(selector);
  }
  return {
   locator(choice){
    assert.equal(choice,'.iw-preset-two');
    return {async tap(opts){assert.deepEqual(opts,{timeout:240000});f.calls.push(['tap',selector+' '+choice]);open=false;}};
   },
   async waitFor(opts){assert.deepEqual(opts,{state:'hidden',timeout:240000});assert.equal(open,false);}
  };
 };
 const receipt=await enterRangeFromMenu(f.page,'http://127.0.0.1:1234',{touch:true,firstRunTouchPreset:true});
 assert.deepEqual(f.calls.slice(1,3),[['tap','.iw-touch-preset .iw-preset-two'],['tap','.iw-ui [data-id="play"]']]);
 assert.deepEqual(receipt.route,['main','mode','range']);
 assert.equal(receipt.gestures.length,2);
});
test('untrusted input, wrong mode and denied admission remain failures',async()=>{
 for(const opts of [{trusted:false},{wrongMode:true},{denyAudio:true}]){let receipt;await assert.rejects(enterRangeFromMenu(fixture(opts).page,'http://127.0.0.1:1234',{onProgress:r=>{receipt=r;}}));assert(receipt);if(opts.denyAudio){assert.equal(receipt.gestures.length,2);assert.deepEqual(receipt.route,['main','mode']);}}
});
test('entry never bypasses production audio or match admission',()=>{
 const source=fs.readFileSync(new URL('../lib/inkwave-range-menu-entry.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(source,/startMatch|prepareMatch\(|\.resume\(|\.init\(|AudioContext|ignoreHTTPSErrors|autoplay-policy/);
 assert.match(source,/window\.__G\?\.match\?\.range&&window\.__G\.match\.state==='playing'/);
});
function controlFixture({current='mode',screen='mode',inert=false,opacity=1,parentOpacity=1,duplicate=false,outside=false,disabled=false,leaving=false}={}){
 const root={inert,parentNode:null,opacity:parentOpacity,contains:()=>!outside};
 const control={disabled,opacity,parentElement:root,closest:s=>s==='[data-nav]'?control:leaving?root:null};
 const window={__inkwave:{menus:{current,_scr:{name:screen,el:root}}}};
 const document={querySelectorAll:()=>duplicate?[control,control]:[control]};
 const getComputedStyle=e=>({opacity:String(e.opacity)});
 const run=fn=>vm.runInNewContext('('+fn.toString()+')',{window,document,getComputedStyle})({selector:'.target',menu:'mode'});
 return {run,window,root,control,getComputedStyle};
}
test('readiness matches effective opacity, current screen and inert ownership',()=>{
 assert.equal(controlFixture({opacity:.8,parentOpacity:.8}).run(rangeMenuControlReady),true);
 for(const opts of [{opacity:0},{opacity:.6},{opacity:.8,parentOpacity:.7},{inert:true},{current:'main'},{screen:'main'},{duplicate:true},{outside:true},{disabled:true},{leaving:true}])assert.equal(controlFixture(opts).run(rangeMenuControlReady),false,JSON.stringify(opts));
});
test('actual production guard can reject a trusted captured click before acceptance',()=>{
 const source=fs.readFileSync(new URL('../../patches/local-quality/menu.mjs',import.meta.url),'utf8');
 const body=source.slice(source.indexOf('  const visibleItem='),source.indexOf('  if(settings)',source.indexOf('  const visibleItem=')));
 assert(body.includes('e.stopImmediatePropagation();e.preventDefault();'));
 for(const opts of [{opacity:.8,parentOpacity:.7},{inert:true},{current:'main'},{},]){
  const f=controlFixture(opts),m=f.window.__inkwave.menus,listeners={};
  m.el={addEventListener:(type,fn)=>{listeners[type]=fn;}};
  const guard=vm.runInNewContext('(function(){const pending=m=>!!(m._scr&&m.current!==m._scr.name);'+body+';return guardInput;})()',{env:{getComputedStyle:f.getComputedStyle}});guard(m);
  const event={target:f.control,isTrusted:true,stopped:false,prevented:false,stopImmediatePropagation(){this.stopped=true;},preventDefault(){this.prevented=true;}};
  listeners.pointerdown(event);const documentCapturedTrusted=event.isTrusted;listeners.click(event);
  assert.equal(documentCapturedTrusted,true);
  const ready=f.run(rangeMenuControlReady);assert.equal(event.stopped,!ready);assert.equal(event.prevented,!ready);
 }
});
test('preclick readiness shares action budget and does not retry or mutate screens',()=>{
 const source=fs.readFileSync(new URL('../lib/inkwave-range-menu-entry.mjs',import.meta.url),'utf8');
 assert(source.indexOf('waitForFunction(rangeMenuControlReady')<source.indexOf('button.tap('));
 assert.equal((source.match(/button\.tap\(/g)||[]).length,1);assert.equal((source.match(/button\.click\(/g)||[]).length,1);
 assert.match(source,/deadline=Date\.now\(\)\+timeout/);assert.match(source,/tap\(\{timeout:remaining\(\)\}\)/);
 assert.doesNotMatch(source,/\.inert\s*=|\.current\s*=(?!=)|\.opacity\s*=/);
});
test('late readiness receipt cannot reset the pointer action deadline',async()=>{
 const f=fixture();let clock=1000;const now=Date.now,wait=f.page.waitForFunction;
 try{
  Date.now=()=>clock;
  f.page.waitForFunction=async(fn,arg,opts)=>{await wait(fn,arg,opts);if(fn.name==='rangeMenuControlReady')clock+=240000;};
  await assert.rejects(enterRangeFromMenu(f.page,'http://localhost'),/deadline exceeded/);
  assert.deepEqual(f.calls,[['goto','http://localhost/?skipTitle']]);
 }finally{Date.now=now;}
});

for(const [phase,index,clicks] of [['Play monitor',0,0],['Play receipt',1,1],['Range monitor',2,1],['Range receipt',3,2]]){
 test('stalled '+phase+' respects the action deadline without retrying input',async()=>{
  const f=fixture(),evaluate=f.page.evaluate;
  let calls=0,progress,watchdog;
  f.page.evaluate=(...args)=>calls++===index?new Promise(()=>{}):evaluate(...args);
  try{
   const stalled=enterRangeFromMenu(f.page,'http://localhost',{timeout:10,onProgress:r=>{progress=r;}});
   const outside=new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error('entry never reached its error handler')),500);});
   await assert.rejects(Promise.race([stalled,outside]),{name:'TimeoutError',message:'Range menu action deadline exceeded'});
  }finally{clearTimeout(watchdog);}
  assert.equal(f.calls.filter(([kind])=>kind==='click').length,clicks);
  assert.equal(calls,index+1);
  assert.equal(progress.gestures.length,index<2?0:1);
  assert.deepEqual(progress.route,index<2?['main']:['main','mode']);
 });
}

for(const useDefault of [false,true])test('healthy entry keeps the same trusted route with '+(useDefault?'shared 240s':'explicit 120s')+' budget',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1000});
 const f=fixture(),evaluate=f.page.evaluate,wait=f.page.waitForFunction,locator=f.page.locator;
 const budget=useDefault?240000:120000;
 f.page.evaluate=async(...args)=>{t.mock.timers.tick(7);return evaluate(...args);};
 f.page.waitForFunction=async(fn,arg,opts)=>{
  assert.equal(opts.timeout,fn===rangeMenuControlReady?budget-7:budget);
  if(fn===rangeMenuControlReady)t.mock.timers.tick(11);
  return wait(fn,arg,opts);
 };
 f.page.locator=s=>{const button=locator(s);return {...button,click:async(opts)=>{
  assert.equal(opts.timeout,budget-18);t.mock.timers.tick(15);return button.click(opts);
 }};};
 const progress=[],options={onProgress:r=>progress.push([r.route.join('/'),r.gestures.length])};
 if(!useDefault)options.timeout=budget;
 const receipt=await enterRangeFromMenu(f.page,'http://localhost',options);
 assert.deepEqual(receipt.route,['main','mode','range']);
 assert.deepEqual(progress,[['main',0],['main',1],['main/mode',1],['main/mode',2],['main/mode/range',2]]);
 assert.equal(f.listeners.size,0);
});

test('late gesture receipt cannot pass even when the renderer returns a trusted click',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1000});
 const f=fixture(),evaluate=f.page.evaluate;
 f.page.evaluate=async(fn,...args)=>{
  const value=await evaluate(fn,...args);
  if(args[0]===undefined)t.mock.timers.tick(100);
  return value;
 };
 let progress;
 await assert.rejects(enterRangeFromMenu(f.page,'http://localhost',{timeout:100,onProgress:r=>{progress=r;}}),{name:'TimeoutError'});
 assert.equal(progress.gestures.length,0);
 assert.equal(f.calls.filter(([kind])=>kind==='click').length,1);
});
