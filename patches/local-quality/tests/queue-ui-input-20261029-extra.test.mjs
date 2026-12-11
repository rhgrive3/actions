import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import {parse} from '../../loading-cache/vendor/acorn.mjs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {createFrameTimingProbe} from '../range-frame-profiler.mjs';
import {createPlatformSimulationDebt} from '../platform-simulation-debt.mjs';
import {decodeSwitchMotionReport,createSwitchHIDReader} from '../../splatoon3/runtime/controller-motion.mjs';
const read=p=>fs.readFileSync(new URL('../../../'+p,import.meta.url),'utf8');
const before=JSON.parse(fs.readFileSync(new URL('./fixtures/queue-ui-input-20261029-extra-before.json',import.meta.url)));
const comp=rel=>adaptBuildSource(rel,read('inkwave-public/'+rel));
const member=(source,name)=>{const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'});for(const decl of ast.body){const n=decl.declaration||decl;if(n.type==='ClassDeclaration'){const method=n.body.body.find(x=>x.key.name===name);if(method)return source.slice(method.start,method.end);}}throw Error(name);};
const compile=(s,name,env={})=>new Function(...Object.keys(env),'return ({'+s+'}).'+name)(...Object.values(env));
const noop=()=>{};
const slice=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j);};
test('actual minimap FX age follows 30/60/120 Hz and low Hz; force captures cannot spend stale credit',()=>{
 const after=comp('src/game/minimap.js');
 function fixture(source){const fxList=[],G={teamHex:['#a','#b'],projectiles:{bombs:[],clouds:[]}},draws=[];const ctx=new Proxy({drawImage:noop},{get(o,k){return o[k]||noop;},set(o,k,v){o[k]=v;return true;}});const env={fxList,G,TAU:Math.PI*2,STORM_LINE_DASH:[4,4],SOLID_LINE_DASH:[]};const o={_built:true,_inkGen:0,time:0,timer:10,flashT:9,version:1,paint:{version:1},_teamKey:'#a#b',_theme:'day',_band:0,_composeAcc:0,_composeDirty:false,w:10,h:10,s:1,ctx,level:{spawnPads:[]},toCanvas:noop,_drawInk:noop};const compose=compile(member(source,'_compose'),'_compose',env);o._compose=dt=>{draws.push(fxList.map(f=>f.t));compose.call(o,dt);};o.update=compile(member(source,'update'),'update',env);o.tickHidden=compile(member(source,'tickHidden'),'tickHidden',env);return{o,fxList,draws};}
 for(const hz of [30,60,120,2,4,8]){const f=fixture(after);f.fxList.push({t:0,life:.9,kind:'boom',x:0,z:0,r:1,team:0});let t=0;while(t<.9-1e-9){f.o.update(1/hz);t+=1/hz;if(t<.9-1e-9)assert(Math.abs(f.fxList[0].t-t)<1e-10);}f.o.update(1/hz);assert.equal(f.fxList.length,0);f.o.update(.1);const n=f.draws.length;for(let i=0;i<20;i++)f.o.update(1/hz);assert.equal(f.draws.length,n,'one erase then idle');}
 const old=fixture(before.minimap),now=fixture(after);for(const f of [old,now]){for(let i=0;i<50;i++)f.o.update(.02);f.fxList.push({t:0,life:.9,kind:'boom',x:0,z:0,r:1,team:0});f.o.update(0,true);}assert.equal(now.fxList[0].t,0);assert.equal(old.fxList[0].t,.12,'negative control stale composite credit ages newly spawned FX');now.o.tickHidden(.5);assert.equal(now.fxList[0].t,.5);now.o.update(.4);assert.equal(now.fxList.length,0);
});
test('actual minimap base integer shadow kernel preserves every RGBA byte on native mixed terrain',()=>{
 const after=comp('src/game/minimap.js');const env={G:{game:{theme:'day'}},lin2s:c=>Math.round((c<=.0031308?c*12.92:1.055*Math.pow(c,1/2.4)-.055)*255)};
 function run(source,w,h){let output;const n=w*h,o={w,h,s:1,flip:false,hgt:Float32Array.from({length:n},(_,i)=>((i*17)%27)/4),topBlock:Int16Array.from({length:n},(_,i)=>i%9===0?-1:0),nrm:new Float32Array(n*2),level:{native:true,blocks:[{color:{r:.3,g:.4,b:.5},axes:[{}, {x:0,z:0}]}]},bctx:{save:noop,restore:noop,beginPath:noop,moveTo:noop,lineTo:noop,stroke:noop,createImageData:()=>({data:new Uint8ClampedArray(n*4)}),putImageData:img=>output=img.data}};compile(member(source,'_drawBase'),'_drawBase',env).call(o);return output;}
 for(const [w,h] of [[1,1],[32,19],[128,97]])assert.deepEqual(run(after,w,h),run(before.minimap,w,h));
});
test('actual composed identity snapshot reuses stable values but never aliases Joy-Con source indices',()=>{
 const start='    const previous = this._padIdentity;',end='    const disconnected = this._padDisconnected;';const a=slice(before.input,start,end),b=slice(comp('src/core/input.js'),start,end);const make=s=>new Function('pad',s+'return identity;');const left=make(a),right=make(b);const o={_padIdentity:null};const p={index:0,id:'L+R',mapping:'standard',_inkwaveJoyconPair:true,_inkwaveJoyconIndices:[0,1]};let current=right.call(o,p);o._padIdentity=current;for(let i=0;i<100;i++){assert.equal(right.call(o,p),current);assert.deepEqual(right.call(o,p),left.call(o,p));}p._inkwaveJoyconIndices[1]=2;const next=right.call(o,p);assert.notEqual(next,current);assert.deepEqual(current.joyconIndices,[0,1]);assert.deepEqual(next.joyconIndices,[0,2]);assert.equal(right.call(o,null),null);
});
test('actual warmup race clears settled fallback on success/rejection and preserves timeout completion',async()=>{
 const old=member(before.main,'_warmCharacters'),after=member(comp('src/main.js'),'_warmCharacters');const get=s=>slice(s,'      if (jobs.length)','\n    }');
 for(const mode of ['resolve','reject','timeout','empty']){const timers=new Map();let id=0;const env={setTimeout:f=>{timers.set(++id,f);return id;},clearTimeout:i=>timers.delete(i)};const fn=new Function(...Object.keys(env),'return async function(jobs){'+get(after)+'};')(...Object.values(env));const jobs=mode==='empty'?[]:[mode==='resolve'?Promise.resolve():mode==='reject'?Promise.reject(Error('load failed')):new Promise(noop)];const p=fn(jobs);if(mode==='timeout')[...timers.values()][0]();if(mode==='reject')await assert.rejects(p,/load failed/);else await p;assert.equal(timers.size,0);}
 assert(get(old).includes('setTimeout(r, 8000)'));
});
function fakeDOM(){const nodes=[];const doc={body:{appendChild(el){el.parentNode=this;nodes.push(el);}},createElement(tag){return{tag,style:{},setAttribute:noop,focus:noop,select:noop,addEventListener(_,fn){this.click=fn;},remove(){this.parentNode=null;const i=nodes.indexOf(this);if(i>=0)nodes.splice(i,1);}};}};return {doc,nodes};}
test('real profiler fallback deduplicates, retires on success/dispose and rejects late rejected writes',async()=>{
 const {doc,nodes}=fakeDOM();let mode='deny',rejectPending;const env={document:doc,navigator:{clipboard:{writeText(){if(mode==='deny')return Promise.reject(Error('denied'));if(mode==='pending')return new Promise((_,reject)=>rejectPending=reject);return Promise.resolve();}}}};const probe=createFrameTimingProbe({env,game:{}});const button=nodes.find(n=>n.tag==='button');for(let i=0;i<3;i++)await button.click();assert.equal(nodes.filter(n=>n.tag==='textarea').length,1);mode='ok';await button.click();assert.equal(nodes.filter(n=>n.tag==='textarea').length,0);mode='pending';const pending=button.click();probe.dispose();rejectPending(Error('denied'));await pending;assert.equal(nodes.length,0);await probe.ready;assert.equal(nodes.length,0);
});
test('actual WebHID scalar decoder exactly matches frozen decoder for calibrated and nominal report boundaries',()=>{
 const source=before['patches/splatoon3/runtime/controller-motion.mjs'].replace(/^import .*;\n/gm,'').replaceAll('export ','');const old=vm.runInNewContext(source+'\ndecodeSwitchMotionReport',{performance:{now:()=>42},Date,Uint8Array,DataView,ArrayBuffer,console});
 for(const reportId of [0x30,0x31,0x32,0x33,0x21])for(const bytes of [0,24,48])for(const bias of [0,-2,NaN,Infinity])for(const gyroCalibration of [null,{status:'calibrated',source:'fixture',gyroOffsets:[1,-2,3],gyroDpsPerCount:[.01,.02,.03]}]){const data=new DataView(new ArrayBuffer(bytes));for(let i=0;i+1<bytes;i+=2)data.setInt16(i,(i*397)%3000-1500,true);const options={reportId,gyroCalibration,biasX:bias,biasY:1,biasZ:-4,averageFrames:true};const a=old(data,options),b=decodeSwitchMotionReport(data,options);delete a.timestamp;delete b.timestamp;assert.equal(JSON.stringify(b),JSON.stringify(a));}
});
test('suspended WebHID listener skips packet decode but direct accept and mutable custom options retain contract',()=>{
 let listener,reads=0;const device={addEventListener:(_,fn)=>listener=fn,removeEventListener:noop};const reader=createSwitchHIDReader({device,integrateReports:true,initiallySuspended:true});const event={get data(){reads++;throw Error('suspended data should not be read');}};listener(event);assert.equal(reads,0);reader.resume();assert.throws(()=>listener(event),/suspended data/);reader.suspend();reader.dispose?.();
 const bytes=new DataView(new ArrayBuffer(48));bytes.setInt16(18,20,true);const opts={scale:.01};const custom=createSwitchHIDReader(opts);const a=custom.feedReport(bytes,0x30);opts.scale=.02;const b=custom.feedReport(bytes,0x30);assert.equal(b.pitchRate,a.pitchRate*2);
});
test('actual frame CPU telemetry keeps opt-in stage numbers and skips clocks/stats when disabled',()=>{
 const source=comp('src/main.js');const start=slice(source,'    const measureCPU =','    G.renderer.info.reset');
 const middle=source.match(/    const tB = measureCPU[^\n]+/)[0],end=slice(source,'    if (measureCPU) {\n    const tC','    // HUD');
 let reads=0,stats=0;const G={renderer:{info:{get render(){stats++;return{calls:3,triangles:5};}}}};const execute=(owner,search)=>new Function('G','performance','location',start+middle+'\n'+end).call(owner,G,{now:()=>++reads},{search});
 const owner={settings:{debugMode:false},platform:{profilerEnabled:false}};for(let i=0;i<120;i++)execute(owner,'');assert.equal(reads,0);assert.equal(stats,0);assert.equal(owner.perf,undefined);owner.settings.debugMode=true;execute(owner,'');assert.equal(reads,3);assert.equal(owner.perf.sim,.05);assert.equal(owner.perf.render,.05);assert.equal(owner.perf.calls,3);owner.settings.debugMode=false;owner.platform.profilerEnabled=true;execute(owner,'');assert.equal(reads,6);execute({settings:{}},'?perf');assert.equal(reads,9);
});
test('actual ScreenFX skips dormant color writes and refreshes every uniform on first visible frame',()=>{
 const old=slice(before.screenfx,'    // ---- uniforms','\n  _decayAll(dt)').replace(/\n  }\s*$/,'');const current=comp('src/fx/screenfx.js');const now=slice(current,'    // ---- uniforms','\n  _decayAll(dt)').replace(/\n  }\s*$/,'');
 assert.match(current,/this\._iwTeamRgb = new Float64Array\(6\)/,'native ScreenFX constructor allocates the RGB cache');
 const clamp=(v,l,h)=>Math.max(l,Math.min(h,v));const env={I:1,clamp,easeOut:t=>1-Math.pow(1-clamp(t,0,1),3),_c:new THREE.Color(),_cc:new THREE.Color(),WHITE:new THREE.Color(1,1,1)};const make=s=>new Function(...Object.keys(env),'return function(local,s,U,dt,game){'+s+'};')(...Object.values(env));const a=make(old),b=make(now);
 function rig(){let colorReads=0;const U={};for(const k of ['uLensColA','uLensColB','uSpeedTint'])U[k]={value:new THREE.Color()};for(const k of ['uEdgeInk','uHeart','uAura','uSwim','uKill','uShimmer','uCharge','uUrgency','uFlash','uFlood'])U[k]={value:new THREE.Vector4()};for(const k of ['uTime','uSpeed','uStretch','uPunch','uBlast','uBlastRing','uChroma','uHurt','uFocus','uDesat','uSat','uFloodDrip','uHole','uLensOn'])U[k]={value:0};const owner={time:2,_iwTeamRgb:new Float64Array(6),_iwTeamRgbValid:false,_teamColor(i){colorReads++;return new THREE.Color(i?.2:.4,.3,.5);},lens:{parts:[],dirty:false,idle:noop},stats:{},pass:{}};return{owner,U,reads:()=>colorReads};}
 const states=['speed','stretch','punch','blast','chroma','edgeInk','aura','heart','hurt','urg','swim','focus','chargePulse','shimmer','kill','flash','desat','satPop','flood','blastT','floodDrip','hole'];const s=Object.fromEntries(states.map(k=>[k,0]));s.sat=1;const x=rig(),y=rig(),local={team:0,enemyTeam:1,alive:true};for(let i=0;i<100;i++){a.call(x.owner,local,s,x.U,1/60,{},true);b.call(y.owner,local,s,y.U,1/60,{},true);assert.equal(y.owner.pass.enabled,false);}assert.equal(x.reads(),200);assert.equal(y.reads(),0);assert.equal(y.U.uTime.value,0,'dormant uniforms remain untouched');
 s.heart=.003;a.call(x.owner,local,s,x.U,1/60,{},true);b.call(y.owner,local,s,y.U,1/60,{},true);assert.equal(y.owner.pass.enabled,true);for(const k of Object.keys(x.U))assert.deepEqual(y.U[k].value,x.U[k].value,k);
});
test('actual scope hides immediately then defers hidden viewport work until reappearance',()=>{
 const source=read('patches/splatoon3/runtime/camera-aim-controls.mjs');const script=source.slice(source.indexOf('let element = null')).replaceAll('export ','');const {doc,nodes}=fakeDOM();let reads=0;const env={document:doc,get innerWidth(){reads++;return 800;},get innerHeight(){reads++;return 600;}};const context=vm.createContext(env);vm.runInContext('const SCOPE_RIM={clear:.4,edge:.48,edgeAlpha:.8,outsideAlpha:.95};'+script,context);const sync=vm.runInContext('syncScopeOverlay',context);sync(1);sync(0);const baseline=reads;for(let i=0;i<100;i++)sync(0);assert.equal(reads,baseline);assert.equal(nodes[0].style.visibility,'hidden');sync(.5);assert(reads>baseline);assert.equal(nodes[0].style.opacity,'0.5');
});
test('actual range atlas uses the existing update boundary and disposal retires all image callbacks',()=>{
 const source=read('patches/practice-range/runtime/pads.mjs');const update=member(source,'update');const beforeUpdate=member(before['patches/practice-range/runtime/pads.mjs'],'update');const start=update.slice(0,update.indexOf('    const glow'));assert(start.includes('this._atlasDirty'));
 const sourceHandler=source.match(/for \(const img of Object.values\(this._icons\)\) img.onload = .*;/)[0];const init=new Function(sourceHandler);const o={_icons:{a:{},b:{},c:{}},t:0,draws:0,_draw(){this.draws++;}};init.call(o);for(const img of Object.values(o._icons))img.onload();assert.equal(o.draws,0);new Function(start.replace('update(dt, on, k, weapon) {','const dt = 1/60;')+'\n').call(o);assert.equal(o.draws,1);assert.equal(o._atlasDirty,false);assert(!beforeUpdate.includes('_atlasDirty'));
 const dispose=member(source,'dispose'),prefix=dispose.slice(dispose.indexOf('    this.disposed'),dispose.indexOf('    this.group'));new Function(prefix).call(o);assert(Object.values(o._icons).every(i=>i.onload===null));
});
test('actual hidden-host release retires only the disposed match deadline and result owners',()=>{
 const source=read('patches/local-quality/platform-game.mjs');
 const code=slice(source,'    r.releaseMatch = match => {','    // #878:');
 const clearResult=slice(source,'function clearHiddenHostResult','function scheduleHiddenHostResult');
 const clearDeadline=slice(source,'function clearHiddenHostDeadline','function scheduleHiddenHostDeadline');
 const current={},retiring={},timers=new Set([1,2]);
 const env={clearTimeout:id=>timers.delete(id),performance:{now:()=>0}};
 const r={owner:{active:true},hiddenHostClock:{match:retiring},hiddenHostDeadline:{match:retiring},hiddenHostTimer:1,hiddenHostResult:{match:current},hiddenHostResultTimer:2};
 // The installed runtime owns a real simulation debt controller. Keep its
 // current-match work queued while the previous hidden match is released.
 r.simulation=createPlatformSimulationDebt({platform:r,match:current},{mode:'match'},env,r);
 r.simulation.afterFrame();r.simulation.beforeFrame(0,.5,500);
 assert.equal(r.simulation.snapshot().pending,1);
 new Function('r','env',clearResult+clearDeadline+code)(r,env);
 r.releaseMatch(retiring);
 assert.equal(r.hiddenHostClock,null);assert.equal(r.hiddenHostDeadline,null);assert.equal(r.hiddenHostTimer,null);
 assert.equal(r.hiddenHostResult.match,current);assert.deepEqual([...timers],[2]);
 assert.equal(r.simulation.snapshot().pending,1,'disposing the old match preserves current simulation ownership');
 r.releaseMatch(retiring);assert.deepEqual([...timers],[2]);assert.equal(r.simulation.snapshot().pending,1);
 r.releaseMatch(current);assert.equal(r.hiddenHostResult,null);assert.equal(timers.size,0);
 assert.equal(r.simulation.snapshot().pending,0,'disposing its match retires the simulation queue');
 assert(member(comp('src/game/match.js'),'dispose').includes('G.game?.platform?.releaseMatch?.(this)'));
});
