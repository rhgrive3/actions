import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './controls-fixture.mjs';
const DT=1/60;
const pad=(buttons=[],axes=[0,0,0,0])=>[{index:0,id:'pad',connected:true,mapping:'standard',axes,buttons:Array.from({length:17},(_,i)=>({pressed:buttons.includes(i),value:buttons.includes(i)?1:0}))}];
async function rig(){
 const f=await fixture(),input=new f.Input({}),a=f.make(),camera={yaw:0,pitch:0,mapK:0},c=new f.PlayerController(a,camera,input);c.computeAim=()=>{};f.G.rig=camera;f.G.actors=[a];f.G.match.controller=c;f.G.settings={...f.DEFAULT_SETTINGS,aimAssist:0};
 const m=input.mobile,classes=new Set();Object.assign(m,{active:true,visible:true,root:{querySelectorAll:()=>[],classList:{toggle(k,v){v?classes.add(k):classes.delete(k);}}}});input.lastDevice='touch';
 function update(){c.update(DT);input.endFrame();}
 function open(){input.lastDevice='touch';m.setMap(true);update();assert.equal(c.mapHeld,true);}
 function key(code,type='keydown'){f.event(type,{code,repeat:false,preventDefault(){}});}
 function poll(buttons=[],axes=[0,0,0,0]){f.setPads(pad(buttons,axes));input.pollPad();}
 return {...f,input,a,c,camera,m,classes,open,key,poll,update};
}
test('#571 keyboard takeover closes the touch latch and restores camera/fire/sub',async()=>{
 const h=await rig();h.open();h.key('KeyW');assert.equal(h.m.mapOpen,false);assert.equal(h.m.buttons.map,false);assert.equal(h.classes.has('is-map'),false);h.input.locked=true;h.input.mouse.dx=20;h.input.mouse.left=true;h.input.mouse.right=true;h.update();assert.equal(h.c.mapHeld,false);assert.notEqual(h.camera.yaw,0);assert.equal(h.a.intent.fire,true);assert.equal(h.a.intent.sub,true);
});
test('#571 deliberate pad takeover closes touch map and restores pad camera/actions',async()=>{
 const h=await rig();h.open();h.poll([5,7],[.8,0,.8,0]);h.update();assert.equal(h.input.navigationDevice,'pad');assert.equal(h.m.mapOpen,false);assert.equal(h.c.mapHeld,false);assert.notEqual(h.camera.yaw,0);assert.equal(h.a.intent.fire,true);assert.equal(h.a.intent.sub,true);
});
test('#571 explicit keyboard/pad map taps close the shared touch latch exactly once',async()=>{
 const h=await rig();h.open();h.key('KeyM');h.update();assert.equal(h.m.mapOpen,false);assert.equal(h.c.mapHeld,false);h.key('KeyM','keyup');h.update();assert.equal(h.c.mapHeld,false);
 h.open();h.poll([3]);h.update();assert.equal(h.m.mapOpen,false);assert.equal(h.c.mapHeld,false);h.poll([]);h.update();h.poll([3]);h.update();assert.equal(h.c.mapHeld,true);
});
test('#571 unchanged held pad axes do not revoke touch map; fresh same-owner pad input does',async()=>{
 const h=await rig(),axes=[.9,-.5,.8,.7];h.poll([],axes);h.update();h.open();h.poll([],axes);h.update();assert.equal(h.input.lastDevice,'pad');assert.equal(h.input.navigationDevice,'touch');assert.equal(h.m.mapOpen,true);assert.equal(h.c.mapHeld,true);
 h.poll([0],axes);h.update();assert.equal(h.input.navigationDevice,'pad');assert.equal(h.m.mapOpen,false);assert.equal(h.c.mapHeld,false);
});
test('#571 pointer cancellation and touch-only toggles retain the same touch map owner',async()=>{
 const h=await rig();h.open();h.m.resetPointers();h.m.onDeviceChange();h.update();assert.equal(h.m.mapOpen,true);assert.equal(h.c.mapHeld,true);h.m.setMap(false);h.update();assert.equal(h.c.mapHeld,false);h.m.setMap(true);h.update();assert.equal(h.c.mapHeld,true);h.m.reset();h.update();assert.equal(h.c.mapHeld,false);
});
test('#571 closed maps have no spurious open transition on alternating input owners',async()=>{
 const h=await rig();for(const owner of ['kbm','pad','touch','pad','kbm']){h.input.lastDevice=owner;h.update();assert.equal(h.m.mapOpen,false);assert.equal(h.c.mapHeld,false);}
});

test('production releaseAll clears pressed CSS and all pointers without single-button release scans',async()=>{
 const h=await rig(),els={};h.m.els={};
 for(const id of ['fire','sub','jump']){const pressed=new Set(['is-down']);els[id]={classList:{remove:k=>pressed.delete(k),contains:k=>pressed.has(k)}};h.m.els[id]=els[id];h.m.buttons[id]=true;}
 h.m.root.querySelectorAll=()=>Object.values(els).filter(el=>el.classList.contains('is-down'));
 h.m._ptr.set(1,{kind:'btn',id:'fire'});h.m._ptr.set(2,{kind:'btn',id:'fire'});h.m._ptr.set(3,{kind:'btn',id:'sub'});h.m._ptr.set(4,{kind:'look'});
 const release=h.m._release;h.m._release=()=>{throw Error('releaseAll must not scan still-held button pointers');};h.m.buttons.map=true;
 h.m._releaseAll(true);assert.equal(h.m._ptr.size,0);assert.equal(h.m.buttons.map,true);
 for(const id of ['fire','sub','jump']){assert.equal(h.m.buttons[id],false);assert.equal(els[id].classList.contains('is-down'),false);}
 h.m._release=release;h.m._releaseAll(false);assert.equal(h.m.buttons.map,false);
});

function installFixtureFloor(f) {
 f.G.level.spawnPads=[new f.THREE.Vector3(),new f.THREE.Vector3(0,0,15)];
 f.G.physics.groundProbe=(_x,_y,_z,_r,_d,_foot,out)=>{out.hit=false;return out;};
}

test('retired touch callbacks do not change their controller during dispose or in a no-player lobby',async()=>{
 const f=await fixture({match:true,production:true}),input=new f.Input({}),mobile=input.mobile,rig={yaw:0,pitch:0,mapK:0};
 const make=extra=>new f.Match({mode:'turf',duration:30,weapon:'shooter',noBots:true,input,rig,CharacterClass:f.make().character.constructor,...extra});
 f.G.scene={add(){},remove(){}};installFixtureFloor(f);
 const match=f.G.match=make({});
 match.setup();const controller=match.controller,retiredCallback=mobile.onMapChange;
 assert.equal(match.state,'init');
 mobile.setMap(true);assert.equal(controller.mapHeld,true,'published local before GO still receives touch map changes');
 mobile.setMap(false);assert.equal(controller.mapHeld,false);
 match.dispose();assert.equal(f.G.match,match,'owner pointer may still be visible after dispose');
 assert.equal(f.G.local,null);assert.equal(f.G.actors.length,0);
 mobile.setMap(true);assert.equal(controller.mapHeld,false,'retired roster cannot acquire a map latch');
 assert.equal(mobile.mapOpen,true,'raw touch UI keeps its original local state');
 mobile.reset();assert.equal(mobile.mapOpen,false);
 const lobby=f.G.match=make({attract:true});lobby.setup();
 assert.equal(lobby.controller??null,null);
 assert.equal(mobile.onMapChange,retiredCallback,'a no-player match does not install another controller callback');
 mobile.setMap(true);assert.equal(controller.mapHeld,false,'lobby input cannot drive the old controller');
 mobile.reset();
});

test('unpublished, retired-generation and different-input callbacks cannot drive an actor',async()=>{
 const h=await rig(),oldCallback=h.m.onMapChange;
 const same=new h.PlayerController(h.a,h.camera,h.input);h.G.match.controller=same;
 oldCallback(true);assert.equal(same.mapHeld,false,'old callbacks cannot switch a replacement using the same input');
 h.m.setMap(true);assert.equal(same.mapHeld,true);
 h.m.reset();assert.equal(same.mapHeld,false);
 const input=new h.Input({}),foreign=new h.PlayerController(h.a,h.camera,input);
 h.G.match.controller=foreign;
 h.m.onMapChange(true);assert.equal(same.mapHeld,false,'different active input cannot wake the prior controller');
 assert.equal(foreign.mapHeld,false);
 h.G.match.controller=null;input.mobile.setMap(true);
 assert.equal(foreign.mapHeld,false,'outside an installed match the raw device can update without any actor');
 h.G.match.controller=foreign;
 input.mobile.setMap(false);input.mobile.setMap(true);assert.equal(foreign.mapHeld,true);
});

test('respawn keeps the published touch map owner until actual roster retirement',async()=>{
 const h=await rig();installFixtureFloor(h);h.a.splat(null,'water');assert.equal(h.a.alive,false);
 h.m.setMap(true);assert.equal(h.c.mapHeld,true);assert.equal(h.c.respawnMapOpen(),true);
 h.m.setMap(false);assert.equal(h.c.mapHeld,false);
 h.a.respawn();assert.equal(h.a.alive,true);
 h.m.setMap(true);assert.equal(h.c.mapHeld,true);
 h.m.reset();assert.equal(h.c.mapHeld,false);
});
