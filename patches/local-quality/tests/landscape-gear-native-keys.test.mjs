import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {fileURLToPath,pathToFileURL} from 'node:url';import {test} from 'node:test';
import {adaptLandscapeGearNativeKeys} from '../landscape-gear-native-keys-adapter.mjs';
import {practiceFixture} from './helpers/practice-gear-dom-fixture.mjs';
import {parse} from '../../loading-cache/vendor/acorn.mjs';
import {transformSync} from 'esbuild';
import {compactModuleStrings} from '../../../scripts/lib/inkwave-source-compaction.mjs';
const root=process.env.INKWAVE_TEST_ROOT||fileURLToPath(new URL('../../../',import.meta.url));
const raw=()=>fs.readFileSync(path.join(root,'inkwave-public/src/ui/menus.js'),'utf8');
function event(key='Enter'){return {key,code:({Enter:'Enter',' ':'Space',Tab:'Tab',Escape:'Escape',ArrowDown:'ArrowDown'})[key],repeat:false,prevented:0,stopped:0,preventDefault(){this.prevented++},stopPropagation(){this.stopped++}};}
function nativeRoute(source,tag){const start=source.indexOf('  handleKey(e) {'),end=source.indexOf('\n  _modalBlocksKeys()',start);assert(start>=0&&end>start);const document={activeElement:{tagName:tag}};const constants=['MENU_MODIFIERS','MENU_BY_CODE','MENU_BY_KEY'].map(name=>{const at=source.indexOf('const '+name+' =');assert(at>=0);return source.slice(at,source.indexOf(';',at)+1);}).join('\n');const Menu=vm.runInNewContext(constants+'\nclass Menu{'+source.slice(start,end)+'};Menu',{document});const m=new Menu(),routes=[];Object.assign(m,{current:'loadout',el:{contains:()=>true},_scr:null,setInputMode(){},_nav:dir=>routes.push(dir)});return {m,routes};}
function guarded(source,{touch=true,landscape=true,gear=true,owned=true}={}){const marker=source.indexOf('// Landscape native gear controls keep activation/focus keys.');assert(marker>=0);const end=source.indexOf("    const countEl =",marker);const screen={contains:()=>owned,addEventListener(type,fn){assert.equal(type,'keydown');this.handler=fn}};const control={closest:s=>{assert.equal(s,'details.s3-gear');return gear?{}:null}};const context={document:{documentElement:{classList:{contains:()=>touch}}},matchMedia:()=>({matches:landscape})};const install=vm.runInNewContext('(function(el){'+source.slice(marker,end)+'})',context);install.call({el:{classList:{contains:()=>false}}},screen);return {screen,target:{closest:s=>{assert.equal(s,'summary, button');return control}}};}
test('actual production handleKey reproduces default cancellation and wrong background menu routing for native gear controls',async()=>{
 const {adaptBuildSource}=await import(pathToFileURL(path.join(root,'scripts/inkwave-source-composition.mjs')));const source=adaptBuildSource('src/ui/menus.js',raw());
 for(const tag of ['SUMMARY','BUTTON'])for(const[key,dir]of [['Enter','accept'],[' ','accept'],['Tab','tab_next']]){const f=nativeRoute(source,tag),e=event(key);assert.equal(f.m.handleKey(e),true);assert.equal(e.prevented,1);assert.deepEqual(f.routes,[dir]);}
 const gear=fs.readFileSync(path.join(root,'patches/splatoon3/runtime/gear.mjs'),'utf8');
 assert.match(gear,/summary\.textContent = 'ギアパワー'/);assert(!gear.includes("summary.addEventListener('keydown'"));
});
test('delegated landscape guard stops only gear native activation/Tab bubbling, never its default',()=>{
 const source=adaptLandscapeGearNativeKeys('src/ui/menus.js',raw());
 for(const key of ['Enter',' ','Tab']){const f=guarded(source),e=event(key);e.target=f.target;f.screen.handler(e);assert.equal(e.stopped,1);assert.equal(e.prevented,0);}
 for(const key of ['Escape','ArrowDown']){const f=guarded(source),e=event(key);e.target=f.target;f.screen.handler(e);assert.equal(e.stopped,0);assert.equal(e.prevented,0);}
 for(const options of [{landscape:false},{touch:false},{gear:false},{owned:false}]){const f=guarded(source,options),e=event();e.target=f.target;f.screen.handler(e);assert.equal(e.stopped,0);}
});
test('adapter is fail-closed and leaves every other owner byte-identical',()=>{
 const before=raw(),after=adaptLandscapeGearNativeKeys('src/ui/menus.js',before);assert.throws(()=>adaptLandscapeGearNativeKeys('src/ui/menus.js',after),/repeated/);assert.throws(()=>adaptLandscapeGearNativeKeys('src/ui/menus.js',''),/expected one/);
 const start=after.indexOf('    // Landscape native gear controls keep activation/focus keys.'),end=after.indexOf("    const countEl =",start);assert.equal(after.slice(0,start)+after.slice(end),before);
 for(const rel of ['styles/ui.css','styles/mobile.css','src/config.js'])assert.equal(adaptLandscapeGearNativeKeys(rel,before),before);
});
test('candidate composes once after all current production adapters and retains normal card/filter owners',async()=>{
 const {adaptBuildSource}=await import(pathToFileURL(path.join(root,'scripts/inkwave-source-composition.mjs')));
 const before=adaptBuildSource('src/ui/menus.js',raw());
 const marker='// Landscape native gear controls keep activation/focus keys.';
 const after=before.includes(marker)?before:adaptLandscapeGearNativeKeys('src/ui/menus.js',before);
 assert.equal(after.split('// Landscape native gear controls keep activation/focus keys.').length-1,1);
 assert.match(after,/const countEl = el\.querySelector\('\.iw-seclabel__count'\)/);assert.match(after,/onFocus: \(f\) =>/);assert.match(after,/id: 'w-' \+ id, accept:/);
 assert.equal(after.split("'aria-label': w.name").length,before.split("'aria-label': w.name").length);
 const f=guarded(after),e=event('Enter');e.target=f.target;f.screen.handler(e);assert.equal(e.stopped,1);assert.equal(e.prevented,0);
});

// Portable actual gear-form DOM/state audit (no browser/layout claim).
const runtime=path.join(root,'patches/splatoon3/runtime');
function declaration(code,name){const start=code.indexOf('export const '+name+' =');assert(start>=0);const end=code.indexOf(';',start);return code.slice(start,end+1).replace('export ','');}
function namedFunction(code,name){const start=code.indexOf('export function '+name+'(');assert(start>=0);const end=code.indexOf('\n}',start);return code.slice(start,end+2).replace('export ','');}
async function fixture(){
 const {Element}=await practiceFixture(root),storage=new Map(),applied=[];
 const source=fs.readFileSync(path.join(runtime,'gear.mjs'),'utf8'),clothing=fs.readFileSync(path.join(runtime,'clothing-gear.mjs'),'utf8'),conditional=fs.readFileSync(path.join(runtime,'conditional-gear.mjs'),'utf8');
 const constants=[declaration(source,'ABILITIES'),declaration(source,'SHOES_ABILITIES'),declaration(clothing,'CLOTHING_ABILITIES'),declaration(clothing,'SPLATFEST_TEE'),declaration(conditional,'HEAD_ABILITIES'),namedFunction(clothing,'clothingAbilityAllowed'),namedFunction(source,'abilityAllowed')].join('\n');
 const start=source.indexOf('  function gearPanel() {'),code=source.slice(start,source.lastIndexOf('\n}'));
 const key=source.match(/const STORAGE = '([^']+)'/)[1];
 const empty=()=>Array.from({length:3},()=>({main:'none',subs:['none','none','none']}));
 const context={document:{createElement:tag=>new Element(tag)},readLoadout:()=>JSON.parse(storage.get(key)||JSON.stringify(empty())),localStorage:{setItem:(k,v)=>storage.set(k,v)},STORAGE:key,G:{match:{local:{id:'local'},attract:true}},equip:actor=>applied.push(actor),tuning:{gear:new Proxy({},{get:()=>true})}};
 const panel=vm.runInNewContext(constants+'\n'+code+'; gearPanel;',context);
 return {panel,storage,key,applied};
}
test('actual gear form exposes twelve labeled slots and enforces main-only ability placement',async()=>{
 const f=await fixture(),panel=f.panel(),selects=panel.querySelectorAll('select');assert.equal(selects.length,12);
 assert.equal(new Set(selects.map(s=>s.attributes['aria-label'])).size,12);
 for(let i=0;i<selects.length;i++){
  const ids=selects[i].querySelectorAll('option').map(o=>o.value);
  assert(ids.includes('none'));assert(ids.includes('runSpeed'));
  assert.equal(ids.includes('abilityDoubler'),i===4);assert.equal(ids.includes('objectShredder'),i===8);assert.equal(ids.includes('comeback'),i===0);
 }
});
test('native gear save/reopen preserves exact piece/slot and doubled clothing labels',async()=>{
 const f=await fixture(),panel=f.panel(),selects=panel.querySelectorAll('select');
 for(const[index,value]of [[0,'runSpeed'],[1,'inkSaverMain'],[4,'abilityDoubler'],[5,'swimSpeed'],[8,'objectShredder']]){selects[index].value=value;selects[index].events.change();}
 const saved=JSON.parse(f.storage.get(f.key));assert.equal(saved[0].main,'runSpeed');assert.deepEqual(saved[0].subs,['inkSaverMain','none','none']);assert.equal(saved[1].main,'abilityDoubler');assert.equal(saved[1].item,'splatfestTee');assert.equal(saved[1].subs[0],'swimSpeed');assert.equal(saved[2].main,'objectShredder');assert.equal(f.applied.length,5);
 const fields=panel.querySelectorAll('fieldset'),labels=fields[1].querySelectorAll('[data-slot]').map(e=>e.textContent);assert(labels.includes('フェスT（倍化）'));assert(labels.includes('追加 1（6）'));
 const reopened=f.panel().querySelectorAll('select');assert.equal(reopened[0].value,'runSpeed');assert.equal(reopened[1].value,'inkSaverMain');assert.equal(reopened[4].value,'abilityDoubler');assert.equal(reopened[5].value,'swimSpeed');assert.equal(reopened[8].value,'objectShredder');
});

function syntax(source) { return parse(source,{ecmaVersion:'latest',sourceType:'module'}); }
function walk(node, out=[], ancestors=[]) {
 if(!node||typeof node.type!=='string')return out;
 out.push({node,ancestors});
 for(const child of Object.values(node)){
  if(Array.isArray(child)){for(const c of child)walk(c,out,[...ancestors,node]);}
  else walk(child,out,[...ancestors,node]);
 }
 return out;
}
function exactly(rows,label){assert.equal(rows.length,1,label);return rows[0];}
const member=(node,name)=>node?.type==='MemberExpression'&&!node.computed&&node.property.name===name;
const reads=(source,node)=>source.slice(node.start,node.end);
const call=(node,name)=>node.type==='CallExpression'&&member(node.callee,name);
function keyListener(source,ast,accept) {
 return exactly(walk(ast).filter(({node})=>call(node,'addEventListener')&&node.arguments[0]?.value==='keydown'&&
  node.arguments[1]&&accept(reads(source,node.arguments[1]))),'exact keyboard listener in production format');
}
function actualReset(source) {
 const {node,ancestors}=keyListener(source,syntax(source),s=>s.includes('NumpadEnter')&&s.includes('preventDefault'));
 const method=ancestors.findLast(n=>n.type==='FunctionExpression'||n.type==='ArrowFunctionExpression');
 const local=walk(method).map(x=>x.node);
 const owner=exactly(local.filter(n=>n.type==='VariableDeclarator'&&n.init?.type==='ArrowFunctionExpression'&&
  ['this.current','this._scr','this._modal','.open'].every(k=>reads(source,n.init).includes(k))),'the reset current panel owner');
 const names=walk(owner.init).map(x=>x.node);
 const ownerScreen=exactly(names.filter(n=>n.type==='BinaryExpression'&&(member(n.left,'_scr')||member(n.right,'_scr'))),'owned screen equality');
 const slot=(member(ownerScreen.left,'_scr')?ownerScreen.right:ownerScreen.left).name;
 const details=exactly(names.filter(n=>member(n,'open')),'open gear panel').object.name;
 const click=exactly(local.filter(n=>call(n,'addEventListener')&&n.callee.object.name===node.callee.object.name&&n.arguments[0]?.value==='click'),'native reset click uses the same button').arguments[1];
 const actions=walk(click).map(x=>x.node).filter(n=>n.type==='CallExpression');
 assert(actions.some(n=>n.callee.name===owner.id.name&&!n.arguments.length),'click uses the same current panel owner');
 const action=exactly(actions.filter(n=>n.type==='CallExpression'&&n.callee.type==='Identifier'&&n.arguments.length===1),'the single native reset action').callee.name;
 const key=node.arguments[1];
 assert(walk(key).some(({node:n})=>n.type==='CallExpression'&&n.callee.name===owner.id.name),'activation uses the same owner');
 for(const n of [slot,details,action])assert.match(n,/^[a-zA-Z_$][\w$]*$/);
 const f=vm.runInNewContext('(function('+[slot,details,action].join(',')+'){const '+reads(source,owner)+';return {key:'+reads(source,key)+',click:'+reads(source,click)+'};})',{});
 return (menu,screen,gear,save)=>f.call(menu,screen,gear,save);
}
function actualScreenGuard(source) {
 const ast=syntax(source), {node}=keyListener(source,ast,s=>s.includes('details.s3-gear')&&s.includes('matchMedia'));
 const handler=node.arguments[1],screenName=node.callee.object.name;
 assert.match(screenName,/^[a-zA-Z_$][\w$]*$/);
 // Build compaction interns only literal values in these zero-argument getters.
 // Bind just getters actually used by this listener, not arbitrary module code.
 const readsFn=new Set(walk(handler).map(x=>x.node).filter(n=>n.type==='CallExpression'&&n.callee.type==='Identifier'&&!n.arguments.length).map(n=>n.callee.name));
 const leaves=ast.body.filter(n=>n.type==='FunctionDeclaration'&&readsFn.has(n.id.name)&&n.params.length===0&&n.body.body.length===1&&
  n.body.body[0].type==='ReturnStatement'&&n.body.body[0].argument?.type==='Literal'&&typeof n.body.body[0].argument.value==='string');
 return ({landscape=true,touch=true,owned=true,gear=true}={})=>{
 const control={closest:s=>{assert.equal(s,'details.s3-gear');return gear?{}:null;}};
 const screen={contains:v=>{assert.equal(v,control);return owned;}},target={closest:s=>{assert.equal(s,'summary, button');return control;}};
 const f=vm.runInNewContext('(function('+screenName+'){'+leaves.map(n=>reads(source,n)).join('\n')+';return '+reads(source,handler)+';})',{
  document:{documentElement:{classList:{contains:k=>{assert.equal(k,'iw-touch');return touch;}}}},
  matchMedia:q=>{assert.equal(q,'(orientation: landscape) and (max-width: 1200px)');return {matches:landscape};}
 });
 return {handler:f.call({el:{classList:{contains:()=>false}}},screen),target};
 };
}

test('catalogue reset preserves native controls only for its current open screen in source and emitted menus',async()=>{
 const {adaptBuildSource}=await import(pathToFileURL(path.join(root,'scripts/inkwave-source-composition.mjs')));
 const relCatalogue='patches/splatoon3/runtime/catalogue.mjs',relMenus='src/ui/menus.js';
 const source=[
  adaptBuildSource(relCatalogue,fs.readFileSync(path.join(root,relCatalogue),'utf8')),
  adaptBuildSource(relMenus,raw())
 ];
 const site=process.env.INKWAVE_LANDSCAPE_GEAR_SITE;
 const render=(code,rel)=>site?fs.readFileSync(path.join(site,rel),'utf8'):compactModuleStrings(transformSync(code,{
  loader:'js',format:'esm',minify:true,charset:'utf8',legalComments:'inline',sourcefile:rel
 }).code).code;
 for(const [label,[catalogue,menus]] of [['source',source],['emitted',[render(source[0],relCatalogue),render(source[1],relMenus)]]]){
  const makeReset=actualReset(catalogue),makeScreenGuard=actualScreenGuard(menus);
  for(const mode of ['current-open','current-without-details','closed','stale','other-menu','modal']){
   const screen={},current=['current-open','current-without-details'].includes(mode),gear=mode==='current-without-details'?null:{open:mode!=='closed'};
   const menu={current:mode==='other-menu'?'locker':'loadout',_scr:mode==='stale'?{}:screen,_modal:mode==='modal'?{}:null},saved=[];
   const reset=makeReset(menu,screen,gear,x=>saved.push(x));
   const keys=['Enter','NumpadEnter',' ','Tab','Escape','ArrowDown','Process'];
   for(const [n,key] of keys.entries()){
    const e=key==='NumpadEnter'?{...event('Enter'),code:key}:
     key==='Process'?{...event(key),code:'NumpadEnter',isComposing:true}:event(key);
    const activation=n<3;
    reset.key(e);
    assert.equal(e.stopped,Number(activation||key==='Tab'),label+' '+mode+'/'+key+' propagation');
    assert.equal(e.prevented,Number(activation&&!current),label+' '+mode+'/'+key+' native default');
    // Dispatch the native click for an allowed activation, and separately
    // ensure even a synthetic click from stale/closed/modal focus is inert.
    if(activation)reset.click();
    assert.equal(saved.length,current?Math.min(n+1,3):0,label+' '+mode+'/'+key+' reset owner');
    assert(saved.every(x=>x===true),label+' exactly the reset action');
   }
  }
  for(const options of [{},{landscape:false},{touch:false},{gear:false},{owned:false}]){
   const f=makeScreenGuard(options);
   for(const key of ['Enter',' ','Tab','Escape','ArrowDown']){
    const e=event(key);e.target=f.target;f.handler(e);
    assert.equal(e.stopped,Number(Object.keys(options).length===0&&['Enter',' ','Tab'].includes(key)),label+' screen '+key);
    assert.equal(e.prevented,0,label+' native screen defaults '+key);
   }
  }
 }
});
