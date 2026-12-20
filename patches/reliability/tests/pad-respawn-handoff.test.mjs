import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resetPlatformInput} from '../../local-quality/platform-input.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const {fixture}=await import(pathToFileURL(path.join(root,'patches/reliability/tests/controls-fixture.mjs')));
const {adaptBuildSource}=await import(pathToFileURL(path.join(root,'scripts/inkwave-source-composition.mjs')));
for(const mode of ['handoff','reconnect','resume'])for(const blocked of [0,2]){
  for(const change of mode==='handoff' ? ['blocked','admitted','button','free-stick'] : ['blocked'])test(mode+'/'+blocked+'/'+change,async()=>{
const f=await fixture({production:true,match:true});
const input=new f.Input({}), local=f.make(), ally=f.make(), rig={yaw:0,pitch:0,mapK:0,mode:'follow',target:local};
const controller=new f.PlayerController(local,rig,input); controller.computeAim=()=>{};
const m=new f.Match({mode:'turf',duration:180}); Object.assign(m,{state:'playing',paused:false,attract:false,local,controller,actors:[local,ally]});
Object.assign(f.G,{match:m,mode:'match',rig,actors:m.actors,settings:{...f.DEFAULT_SETTINGS,aimAssist:0}});
f.G.level.spawnPads=[new f.THREE.Vector3()];
f.G.physics.groundProbe=(_x,_y,_z,_r,_d,_foot,hit)=>{hit.hit=false;return hit;};
ally.pos.set(14,0,10);
const mob=input.mobile, cls=new Set(), writes=[];
let mapOpenValue=mob.mapOpen;
Object.defineProperty(mob,'mapOpen',{configurable:true,get(){return mapOpenValue;},set(value){
 if (value!==mapOpenValue) writes.push({value,stack:new Error().stack?.split('\n').slice(2,7)});
 mapOpenValue=value;
}});
const classList={toggle(k,on){on?cls.add(k):cls.delete(k);},contains(k){return cls.has(k);},add(k){cls.add(k);},remove(k){cls.delete(k);}};
const mapBtn={hidden:false,style:{},classList:{contains:()=>false,add(){},remove(){},toggle(){}}};
Object.assign(mob,{active:true,visible:true,root:{querySelectorAll:()=>[],classList,setPointerCapture(){}},
  els:{map:mapBtn},_stickHome:{x:132,y:575,d:96},_stickR:48,_hitBoxes:{map:{x:900,y:100,d:64}}});
const touch=(id,type,x=900,y=100)=>({pointerId:id,pointerType:'touch',type,clientX:x,clientY:y,
 target:{closest(){return null;}},cancelable:true,preventDefault(){},stopPropagation(){}});
const hudRel='src/ui/hud.js', hudSource=adaptBuildSource(hudRel,fs.readFileSync(path.join(root,'inkwave-public',hudRel),'utf8'));
const hs=hudSource.indexOf('  _jumpTo(i) {'),he=hudSource.indexOf('\n  _updMarkers(',hs);
assert(hs>=0&&he>hs);
const HudClick=vm.runInNewContext('class HudClick {\n'+hudSource.slice(hs,he)+'\n}; HudClick',{G:f.G});
const ui={beacons:[{}],_beaconTargets:()=>[{ok:true,actor:ally}],_local:()=>local,_restart(){},_snd(){throw Error('normal HUD target rejected');}};

const device=(index,id)=>({index,id,connected:true,mapping:'standard',axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))});
const a=device(0,'old'), b=mode==='resume'?a:device(mode==='reconnect'?0:1,mode==='reconnect'?'old':'replacement');
const free=2-blocked;
const tick=()=>{input.pollPad();m.updateController(1/60); input.endFrame();};
f.setPads([a]);tick();
if(mode==='resume')resetPlatformInput(input,controller);
if(mode==='reconnect'){f.setPads([]);tick();}
b.axes[blocked]=.87;b.axes[blocked+1]=.22;f.setPads([b]);tick();
b.axes[free]=.81;tick();
assert.equal(input.lastDevice,'pad');
assert.ok(input.padAxis(free)>.7);
assert.equal(input.padAxis(blocked),0);
assert.equal(mode==='resume'?input._platformPadAxes:input._padTakeoverAxes,blocked===0?1:2);
local.splat(null,'water');assert.equal(local.alive,false);
const blank=touch(39,'pointerdown',900,390);
f.event('pointerdown',blank);mob._down(blank);mob._up(touch(39,'pointerup',900,390));
assert.equal(mob.mapOpen,false,'not opened from arbitrary tap');
const mapDown=touch(41,'pointerdown'), mapUp=touch(41,'pointerup');
f.event('pointerdown',mapDown); mob._down(mapDown); mob._up(mapUp); // actual touch pointer lifecycle
assert.equal(mob.mapOpen,true,'completed mobile tap has opened Turf Map');
m.updateController(1/60);
assert.equal(controller.mapHeld,true);
f.event('pointerdown',touch(42,'pointerdown',400,300)); // actual Input capture on touch pin
HudClick.prototype._jumpTo.call(ui,0); // actual composed HUD owner, DOM target only fixture
assert.equal(controller.pendingRespawnJump?.actor,ally);
input.endFrame();
tick();
assert.equal(input.navigationDevice,'touch');
assert.equal(controller.pendingRespawnJump?.actor,ally);
if(change==='blocked'){b.axes[blocked]=.23;b.axes[blocked+1]=.84;}
if(change==='admitted'){
  b.axes[blocked]=b.axes[blocked+1]=0;tick();
  assert.equal(controller.pendingRespawnJump?.actor,ally,'centering alone is not takeover');
  b.axes[blocked]=.84;
}
if(change==='button')b.buttons[0]={pressed:true,value:1};
if(change==='free-stick')b.axes[free]=-.81;
tick();
const keep=change==='blocked';
assert.equal(input.navigationDevice,keep?'touch':'pad');
assert.equal(mob.mapOpen,keep);
assert.equal(controller.pendingRespawnJump?.actor,keep?ally:undefined);
if(keep){assert.ok(input.padAxis(free)>.7);assert.equal(input.padAxis(blocked),0);assert.equal(input.padAxis(blocked+1),0);}
local.respawn();local.grounded=true;
m.updateController(1/60);
assert.equal(local.superJumpState?.target?.equals(ally.pos)??false,keep);
assert.equal(writes[0].value,true);
assert.ok(writes[0].stack.some(s=>s.includes('MobileInput._up')));
  });
}
