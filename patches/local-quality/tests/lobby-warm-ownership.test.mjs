import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register(new URL('../../../scripts/composer-target-three-loader.mjs',import.meta.url),import.meta.url);

// Use the composed Showcase bodies and real Three Character resources. Only
// the texture/font producer and renderer's completion timing are controlled.
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
const raw=fs.readFileSync(new URL('../../../inkwave-public/src/game/showcase.js',import.meta.url),'utf8');
const built=adaptBuildSource('src/game/showcase.js',raw);
const THREE=await import('../../../inkwave-public/vendor/three/build/three.module.js');
const {G}=await import('../../../inkwave-public/src/core/ctx.js');
const {Character}=await import('../../../inkwave-public/src/game/character.js');
G.settings={quality:'medium'}; G.teamColors=[new THREE.Color('#ff8a14'),new THREE.Color('#2f5bff')];
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const snip=(s,a,b)=>{const x=s.indexOf(a),y=s.indexOf(b,x);assert.ok(x>=0&&y>x,[a,b]);return s.slice(x,y)};
const open=snip(built,"  _lobLoad(L) {","\n  _lobEnv(L)");
assert.equal((open.match(/import\('\.\/lobbySet\.js'\)/g)||[]).length,1);
const release=snip(built,'  _lobRelease() {','\n  _enterSetMode(');
const row=snip(built,"  _lobRowColor(team) {","\n  _lobStanding(");
const colors=snip(built,"  _lobColors(kids = false) {","\n  _lobChar(");
const setup=snip(built,'  _anim() {','\n  /** The saved player look');
const warnings=[], errors=[];
const pending=[], sets=[], chars=[];
let fonts=Promise.resolve(), failUpdate=null;
class FakeSet {
 constructor(_renderer,{teamColors=null}={}){
   this.color=[new THREE.Color('#ff8a14'),new THREE.Color('#2f5bff')];
   if(teamColors)this.color.forEach((col,i)=>col.copy(teamColors[i]));
   this.bakes=[this.color.map(c=>c.getHexString())];
   this.ready=fonts;this.root=new THREE.Group();this.hubSpot={pos:new THREE.Vector3(1,0,-1)};this.environment=new THREE.Texture();this.camera={};this.disposed=0;sets.push(this);}
 setTeamColors(a,b){this.color[0].copy(a);this.color[1].copy(b);this.bakes.push(this.color.map(c=>c.getHexString()));}
 dispose(){this.disposed++;this.environment.dispose();this.root.removeFromParent();}
}
class QACharacter extends Character{
 constructor(opts){super({...opts,sourceMotion:false});this.matsCount=0;this.disposeCount=0;for(const m of new Set(Object.values(this.mats))){m?.addEventListener?.('dispose',()=>++this.matsCount);}chars.push(this);}
 update(...args){if(failUpdate)throw failUpdate;return super.update(...args);}
 dispose(){++this.disposeCount;return super.dispose();}
}
const {compileForTarget}=await import('../showcase-shader-warm.mjs');
const TestShowcase=new Function('G','THREE','loadLobbySet','resolveLobbyQualityName','innerWidth','innerHeight','console','compileForTarget','return class { '+open.replace("import('./lobbySet.js')","loadLobbySet()")+'\n'+release+'\n'+row+'\n'+colors+'\n'+setup+'\n}')(
 G,THREE,()=>Promise.resolve({LobbySet:FakeSet}),v=>v,800,500,{warn:(...args)=>warnings.push(args),error:(...args)=>errors.push(args)},compileForTarget);
const show=new TestShowcase();
show.CharacterClass=QACharacter;
show._profileStyle=()=>({hair:0,skin:1});
show._placeLook=()=>{};
show._lobDecks=()=>{};
show._c=new THREE.Color();
show._lobEnv=L=>{L.scene.environment=L.set.environment};
show.r={compileAsync(scene,camera){const p=deferred();pending.push({...p,scene});return p.promise;}};
function begin(nextFonts=Promise.resolve(),palette=G.teamColors,myTeam=0){
 fonts=nextFonts;
 assert.equal(show.lob??null,null);
 const L=show.lob={scene:new THREE.Scene(),kids:new THREE.Group(),members:new Map(),fx:[],ink:[new THREE.MeshPhysicalMaterial(),new THREE.MeshPhysicalMaterial()],
   sparks:{mesh:new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial())},
   contact:new THREE.InstancedMesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial(),1),
   trail:{dispose(){}},colors:palette.map(c=>c.clone()),myTeam,ready:false,failed:false};
 L.scene.add(L.kids);
 show._lobLoad(L);
 return L;
}

test('late lobby fonts do not release the retired set twice or retire the new lobby',async()=>{
 const fonts=deferred(), old=begin(fonts.promise);
 await flush();
 const oldSet=old.set;
 show._lobRelease();
 const active=begin();
 await flush();
 const current=chars.at(-1), job=pending.pop(), activeSet=active.set;
 fonts.resolve();await flush();
 const observed=[oldSet.disposed,activeSet.disposed,current.disposeCount,active.ready];
 job.resolve();await flush();
 assert.equal(active.ready,true);
 assert.equal(current.disposeCount,1);
 show._lobRelease();
 assert.deepEqual(observed,[1,0,0,false]);
});

test('each retired lobby immediately releases warm resources without disturbing a later lobby',async()=>{
 const retired=[];
 for(let i=0;i<12;i++){
  const lobby=begin();
  await flush();
  const job=pending.pop(),warm=chars.at(-1);
  assert.equal(lobby.kids.children[0],warm.root);
  const ink=warm.weapon.ink.material;
  const watch=()=>warm.sharedDisposals++;
  warm.sharedDisposals=0;ink.addEventListener('dispose',watch);
  show._lobRelease();
  retired.push({lobby,job,warm,ink,watch});
 }
 const observed=retired.reduce((r,{lobby,warm})=>[
  r[0]+warm.disposeCount,r[1]+warm.matsCount,
  r[2]+Number(warm._sourceMotionDisposed),r[3]+Number(!!lobby.scene.environment),
 ],[0,0,0,0]);
 const active=begin();
 await flush();
 const job=pending.pop(), current=chars.at(-1), startWarnings=warnings.length;
 for(let i=0;i<retired.length;i++){
  if(i%2)retired[i].job.reject(new Error('retired compile'));
  else retired[i].job.resolve();
 }
 await flush();
 const activeWasCurrent=show.lob===active&&!active.ready&&!active.failed&&current.disposeCount===0;
 const staleWarnings=warnings.length-startWarnings;
 job.reject(new Error('active compile'));
 await flush();
 assert.equal(active.ready,true,'current compile failure still falls back to first-frame rendering');
 assert.equal(current.disposeCount,1);
 show._lobRelease();
 for(const {ink,watch} of retired)ink.removeEventListener('dispose',watch);
 assert.ok(retired.every(({warm})=>warm.disposeCount===1&&warm.sharedDisposals===0));
 assert.equal(activeWasCurrent,true);
 assert.equal(warnings.at(-1)[1].message,'active compile');
 assert.deepEqual(observed,[12,96,12,0],'all retiring resources are released before the old compiler promises settle');
 assert.equal(staleWarnings,0);
});

test('a synchronous lobby pose failure also releases its warm character',async()=>{
 const failure=new Error('pose failed before compiling');
 failUpdate=failure;
 const lobby=begin();
 try {await flush();}finally{failUpdate=null;}
 const warm=chars.at(-1);
 assert.equal(lobby.failed,true);
 assert.equal(lobby.ready,false);
 assert.equal(errors.at(-1)[1],failure);
 const disposals=warm.disposeCount;
 show._lobRelease();
 if(!warm.disposeCount)warm.dispose();
 assert.equal(disposals,1);
});

test('first room bakes only its initial effective row palette, not a placeholder cubemap',async()=>{
 const palette=['#2f7a78','#cc3093'].map(c=>new THREE.Color(c));
 const active=begin(Promise.resolve(),palette,1);
 await flush();
 const counted=active.set.bakes.slice();
 const ink=active.ink.map(m=>m.color.getHexString());
 pending.pop().resolve();await flush();
 assert.equal(active.ready,true);
 show._lobRelease();
 assert.deepEqual(ink,['cc3093','2f7a78']);
 assert.deepEqual(counted,[['cc3093','2f7a78']]);
});

test('a different palette while waiting for fonts still bakes and a steady room remains deduplicated',async()=>{
 const fonts=deferred(), active=begin(fonts.promise);
 await flush();
 active.colors[1].set('#00c2c9');
 fonts.resolve();await flush();
 pending.pop().resolve();await flush();
 assert.equal(active.ready,true);
 show._lobColors();show._lobColors();
 const counted=active.set.bakes.slice();
 show._lobRelease();
 assert.deepEqual(counted,[['ff8a14','2f5bff'],['ff8a14','00c2c9']]);
});
