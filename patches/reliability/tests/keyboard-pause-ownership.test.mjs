import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const imported=async x=>import(pathToFileURL(root+'/'+x));
const {parse}=await imported('patches/loading-cache/vendor/acorn.mjs');
const {fixture}=await imported('patches/reliability/tests/controls-fixture.mjs');
const {adaptBuildSource}=await imported('scripts/inkwave-source-composition.mjs');
const read=r=>adaptBuildSource(r,fs.readFileSync(root+'/inkwave-public/'+r,'utf8'));
const gameSrc=read('src/main.js'), menuSrc=read('src/ui/menus.js');
assert(parse(menuSrc,{ecmaVersion:'latest',sourceType:'module'}).body.some(node=>
 node.type==='ImportDeclaration'&&node.source.value==='../core/ctx.js'&&
 node.specifiers.some(s=>s.imported?.name==='G'&&s.local.name==='G')),'composed Menus imports the shared game context');
const methods=(src,wanted)=>{const out=new Map(),ast=parse(src,{ecmaVersion:'latest',sourceType:'module'});
 function walk(n){if(!n||typeof n!=='object')return;if(n.type==='MethodDefinition'&&wanted.includes(n.key.name)){assert(!out.has(n.key.name));out.set(n.key.name,src.slice(n.start,n.end));}
 for(const v of Object.values(n))if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v);}
 walk(ast);assert.equal(out.size,wanted.length);return [...out.values()].join('\n');};
const gMethods=methods(gameSrc,['_onKey','pause','resume']);
const mMethods=methods(menuSrc,['handleKey','_nav','_modalBlocksKeys','_resume']);
const mHeader=[...menuSrc.matchAll(/const MENU_(?:MODIFIERS|BY_CODE|BY_KEY) = (?:\[[\s\S]*?\]|\{[\s\S]*?\});/g)].map(x=>x[0]).join('\n');
async function boot(){
 let wall=0;const clock={now:()=>wall};
 const f=await fixture({production:true,match:true,clock});
 const input=new f.Input({}), a=f.make('shooter');a.isLocal=true;a._resolve=()=>{};
 a.special=a.specialCost();
 const rig={yaw:0,pitch:0,mapK:0,mode:'follow',target:a};
 const controller=new f.PlayerController(a,rig,input);controller.computeAim=()=>{};
 const m=new f.Match({duration:180,mode:'turf'});
 Object.assign(m,{local:a,controller,actors:[a],state:'playing',stateT:10,attract:false,paused:false});
 Object.assign(f.G,{match:m,mode:'match',rig,actors:m.actors,local:a,netm:null,settings:{...f.DEFAULT_SETTINGS,aimAssist:0}});
 f.G.projectiles.update=()=>{};f.G.physics.groundProbe=(_x,_y,_z,_r,_d,_foot,hit)=>{if(hit)hit.hit=false;};
 const Game=vm.runInNewContext('class Game {'+gMethods+'};Game',{G:f.G});
 const game=new Game();
 const Menus=vm.runInNewContext(mHeader+'\nclass Menus {'+mMethods+'};Menus',{G:f.G,document:{activeElement:null},performance:clock,safeCall:fn=>fn()});
 const menus=new Menus(), focus={isConnected:true};
 let resumeCalls=0;
 Object.assign(menus,{current:null,_scr:null,_focus:focus,_binds:new Map([[focus,{accept:()=>menus._resume()}]]),api:{resumeMatch:()=>{resumeCalls++;return game.resume();}},
  setInputMode(){},_press(){},_sfx(){},show(s){this.current=s;this._shownAt=wall;this._scr=s?{}:null;},_frozen:()=>false});
 Object.assign(game,{input,match:m,rig,menus,_audioOn:true,_padMenus(){}});
 input.onKey=(e,r)=>game._onKey(e,r);
 f.installClock({G:f.G});
 let events=0;f.on('special:use',e=>{if(e.actor===a)events++;});
 const key=(type,c,key,repeat=false)=>{const trace={code:c,key,repeat,prevented:false,preventDefault(){this.prevented=true;}};f.event(type,trace);return trace.prevented;};
 const snap=()=>({frame:game.s3Clock?.ticks??0,menu:menus.current,paused:m.paused,keyF:input.down('KeyF'),edgeF:input.wasPressed('KeyF'),intent:!!a.intent.special,
  specials:a.stats.specials,gauge:a.special,events});
 return {...f,input,game,a,m,key,snap,resumeCalls:()=>resumeCalls,step(hz=60){wall+=1000/hz;f.runSimulation(game,1/hz);}};
}
for(const hz of [30,60,120])for(const mode of ['held-in-pause','released-in-pause','fresh-after-resume','menu-Q-control'])test('special ownership after pause at '+hz+' Hz: '+mode,async()=>{
  const f=await boot();f.step(hz);
  f.key('keydown','Escape','Escape');f.key('keyup','Escape','Escape');assert.equal(f.m.paused,true);
  assert.equal(f.input.down('KeyF'),false); assert.equal(f.input.wasPressed('KeyF'),false);
  if(mode==='held-in-pause'||mode==='released-in-pause')f.key('keydown','KeyF','f');
  if(mode==='menu-Q-control'){const handled=f.key('keydown','KeyQ','q');assert.equal(handled,true,'settings/pause menu owns Q');}
  for(let i=0;i<Math.ceil(.30*hz);i++)f.step(hz);
  if(mode==='released-in-pause')f.key('keyup','KeyF','f');
  const paused=f.snap();
  f.key('keydown','Enter','Enter');f.key('keyup','Enter','Enter');
  assert.equal(f.m.paused,false,'actual menu key handler invokes focused Resume');
  if(mode==='fresh-after-resume')f.key('keydown','KeyF','f');
  for(let i=0;i<4;i++)f.step(hz);
  const resumed=f.snap();
  if(mode==='menu-Q-control')f.key('keyup','KeyQ','q');
  f.key('keyup','KeyF','f');f.step(hz);
  const released=f.snap();
  assert.equal(paused.specials,0);
  const expected=mode==='fresh-after-resume'?1:0;assert.equal(resumed.specials,expected);assert.equal(resumed.events,expected);
  assert.equal(released.specials,expected);
});
for(const code of ['Escape','KeyP'])for(const mode of ['repeat','fresh','no-repress'])test(code+' pause after Resume: '+mode,async()=>{
  const f=await boot(), k=code==='Escape'?code:'p';f.key('keydown',code,k);assert.equal(f.m.paused,true);for(let i=0;i<24;i++)f.step();
  if(code==='Escape'&&mode==='no-repress'){
    const owner=f.m._simulationOwner={workerStopped:true}, pause=f.game.menus.current;
    f.key('keydown','Enter','Enter');f.key('keyup','Enter','Enter');
    assert.equal(f.resumeCalls(),0,'terminal Worker must not reach the Resume API via Enter');
    assert.equal(f.m.paused,true);
    assert.equal(f.game.menus.current,pause);
    owner.workerStopped=false;
  }
  f.key('keydown','Enter','Enter');f.key('keyup','Enter','Enter');assert.equal(f.m.paused,false,'actual keyboard resume');
  assert.equal(f.resumeCalls(),1);
  if(mode!=='repeat')f.key('keyup',code,k);
  if(mode!=='no-repress')f.key('keydown',code,k,mode==='repeat');
  assert.equal(f.m.paused,mode==='fresh');
});
