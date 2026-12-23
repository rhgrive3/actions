import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {parse} from '../../patches/loading-cache/vendor/acorn.mjs';
import {fixture} from '../../patches/splatoon3/tests/source-fixture.mjs';

const source=fs.readFileSync(new URL('../check-inkwave-hud-authority.mjs',import.meta.url),'utf8');
const privateIcon='spIcon:h.spIcon.cloneNode(false),';
assert.equal(source.split(privateIcon).length-1,1);
const previous=source.replace(privateIcon,'');
// Re-pinned 2026-11-10: unrelated sections of the checker were brought up to
// the owner wipeout cue (2129e29), the shared Splatling ring (c8e82aa),
// and the native Tenta launch used by the separate desktop gauge checker.
// Re-pinned 2026-12-23: only the winner podium probe changed; it now waits for
// the shader hold (showcase-shader-warm.mjs) before stepping the podium clock.
// The Judd cleanup wait (800 ms) also moved from the runner's clock to the page's,
// and the HUD must have faded back in before the following probes.
// The counterfactual is unchanged: the same file minus the private spIcon.
assert.equal(crypto.createHash('sha256').update(previous).digest('hex'),'b15f7bb398ce57fbfb6933f5aa43d66519e86bfbb34d13ee7a9c524e01a76b1a','complete failed 39c collector is the negative counterfactual');
function collectorInitialization(code){
 const sites=[];
 function visit(node){
  if(!node||typeof node!=='object')return;
  if(node.type==='CallExpression'&&node.callee.type==='MemberExpression'&&node.callee.object.name==='Object'&&node.callee.property.name==='assign'&&node.arguments[0]?.name==='holder'&&node.arguments[1]?.type==='ObjectExpression'){
   const keys=node.arguments[1].properties.map(p=>p.key.name);
   if(keys.includes('ret')&&keys.includes('scopeMask')&&keys.includes('subChip'))sites.push(node);
  }
  for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);
 }
 visit(parse(code,{ecmaVersion:'latest',sourceType:'module'}));
 assert.equal(sites.length,1,'actual first Splatling collector initialization');
 return new Function('holder','h','xh','ret','a','document',code.slice(sites[0].start,sites[0].end)+';return holder;');
}
// Minimal DOM API services for a CPU first-call regression. Native HUD and
// native special-icon/reticle policies execute unchanged; this does not test
// browser SVG visibility, which remains in the full strict browser harness.
function element(){
 const child=()=>({
  innerHTML:'',textContent:'',dataset:{},style:{setProperty(){}},
  classList:{add(){},remove(){},contains(){return false;},toggle(){}},
  querySelector:()=>child(),querySelectorAll:()=>[],setAttribute(){},removeAttribute(){},insertAdjacentHTML(){},remove(){},
  appendChild(){},contains:()=>true
 });
 const labels={i:child(),b:child()};
 return {
  innerHTML:'',textContent:'',dataset:{},style:{setProperty(){}},
  classList:{add(){},remove(){},contains(){return false;},toggle(){}},
  firstChild:child(),querySelector:s=>labels[s]??child(),querySelectorAll:()=>[],
  cloneNode:()=>element(),contains:()=>true,appendChild(){},setAttribute(){},removeAttribute(){},insertAdjacentHTML(){},remove(){}
 };
}
function holder(f,code){
 const h={spIcon:element(),scopeMask:element(),subChip:element()};h.spIcon.innerHTML='LIVE_NATIVE_ICON';
 const a={alive:true,weapon:f.WEAPONS.splatling,weaponRunner:{streaming:false}};
 const xh=element(),ret=element(),result=Object.create(f.HUD.prototype);
 collectorInitialization(code)(result,h,xh,ret,a,{createElement:()=>element()});
 result._chargeEl=element();result._chargeSecond=element();
 return {h,a,result};
}
test('failed collector lacks constructor-owned spIcon at the very first native Splatling update',async()=>{
 const f=await fixture({productionComposition:true,extraExports:"export {HUD} from './inkwave-public/src/ui/hud.js';"});
 const {h,result}=holder(f,previous);
 assert.equal(Object.hasOwn(result,'spIcon'),false);
 assert.throws(()=>result._updCrosshair({weapon:'splatling',charge:2/3},1/60),/Cannot set properties of undefined.*innerHTML/);
 assert.equal(h.spIcon.innerHTML,'LIVE_NATIVE_ICON');
});
test('collector owns a private icon before first native update and preserves the live HUD icon',async()=>{
 const f=await fixture({productionComposition:true,extraExports:"export {HUD} from './inkwave-public/src/ui/hud.js';"});
 const {h,a,result}=holder(f,source);
 assert.equal(Object.hasOwn(result,'spIcon'),true);assert.notEqual(result.spIcon,h.spIcon);
 result._updCrosshair({weapon:'splatling',charge:2/3},1/60);
 assert.equal(result._L.kitSpecial,a.weapon.special);
 assert.match(result.spIcon.innerHTML,/<svg/);
 const first=result.spIcon.innerHTML;
 assert.equal(result._chargeEl.style.strokeDashoffset,'0.00');
 assert.equal(result._chargeSecond.style.strokeDashoffset,'100.00');
 a.weapon={...a.weapon,special:'slam'};
 result._updCrosshair({weapon:'splatling',charge:5/6},1/60);
 assert.equal(result._L.kitSpecial,'slam');assert.notEqual(result.spIcon.innerHTML,first);
 assert.equal(result._chargeSecond.style.strokeDashoffset,'50.00');
 assert.equal(h.spIcon.innerHTML,'LIVE_NATIVE_ICON','fixture must never borrow the live icon');
});


test('desktop HUD Tenta probe must earn its deployed lock through the native target and Fire edge',async()=>{
 const start=source.indexOf('        if(!held){\n          // Missiles own a full held gauge');
 const end=source.indexOf('        if(!held){a.reset();',start);
 assert.ok(start>=0&&end>start,'read the actual browser HUD Tenta probe');
 const block=source.slice(start,end);
 const f=await fixture({productionComposition:true,fullRuntime:true,realProjectiles:true,
  extraExports:"export {preOperationGaugeState,specialGaugeLocked} from './patches/splatoon3/runtime/tacticooler-gauge.mjs';"});
 const {G,THREE,preOperationGaugeState,specialGaugeLocked}=f;
 G.camera=new THREE.PerspectiveCamera(60,1.6,.1,100);
 G.camera.position.set(0,3,-8);G.camera.lookAt(0,.7,8);
 const rig=new THREE.Group();rig.position.set(16,2,-5);rig.rotation.y=.35;
 rig.add(G.camera);rig.updateMatrixWorld(true);
 const a=f.make(),target=f.make();target.team=1;target.pos.set(6,0,3);a._resolve=()=>{};a._surface=()=>{};
 a.weapon={...a.weapon,special:'tentaMissiles'};
 const actors=[a,target];G.actors=actors;
 const begin=()=>{a.special=a.specialCost();a._startSpecial();};
 const args=['G','a','preOperationGaugeState','specialGaugeLocked','id','held'];
 const run=code=>new Function(...args,code)(G,a,preOperationGaugeState,specialGaugeLocked,'tentaMissiles',false);
 begin();assert.throws(()=>run(block.slice(block.indexOf('        if(held?!preOperationGaugeState'))),/did not establish tentaMissiles ownership/);
 assert.throws(()=>run(block.replace('a.intent.fire=true;','a.intent.fire=false;')),/did not launch at its native target/);
 assert.equal(specialGaugeLocked(a),false);assert.equal(G.actors,actors);assert.deepEqual(Array.from(target.pos.toArray()),[6,0,3]);
 assert.doesNotThrow(()=>run(block));assert.equal(specialGaugeLocked(a),true);
 assert.equal(G.actors,actors);assert.deepEqual(Array.from(target.pos.toArray()),[6,0,3]);assert.equal(G.projectiles.list.length,0);
 a.reset();assert.equal(a.specialActive,null);assert.equal(specialGaugeLocked(a),true);
});
