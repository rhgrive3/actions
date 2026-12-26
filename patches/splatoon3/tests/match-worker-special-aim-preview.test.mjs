import { snapshotWorkerWorldModels } from '../runtime/match-world-models.mjs';
import { snapshotFlyingEffects } from '../runtime/match-flying-view.mjs';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { applyWorkerSpecialAimPreview, readWorkerSpecialAimPreview, packWorkerSpecialAimPreview,
  clearWorkerSpecialAimPreview, SPECIAL_AIM_VIEW_TTL_MS } from '../runtime/match-special-aim-preview.mjs';
import { fixture } from './source-fixture.mjs';

const blank = (id) => ({alive:true, isLocal:true, team:0, specialActive:{id, activation:3}});
const round = (me, actors = [me]) => ({local:me, actors, mode:'turf', state:'playing'});
const advance = 1/60;

test('projection holds all independent locks including launching and expires on authority changes or loss', () => {
  const owner=blank('tentaMissiles'), m=round(owner);
  for (let k=0;k<5;k++) m.actors.push({alive:true,team:1});
  const count = m.actors.length;
  const rows=m.actors.slice(1).map((actor,i)=>({actor, x:.1*i,y:.05*i}));
  const preview={limit:140/360,launching:true,rows,allEnemies:[]};
  const packet=packWorkerSpecialAimPreview(m,m.actors,{},()=>preview,()=>null);
  assert.equal(packet[3].length,5);
  assert.deepEqual(packet[3].map(x=>x[0]),[1,2,3,4,5]);
  const me=blank('tentaMissiles'), actors=[me, ...Array.from({length:count-1},()=>({alive:true,team:1}))], match=round(me,actors);
  const G={match,game:{R:{}}};
  applyWorkerSpecialAimPreview(match,structuredClone(packet),THREE,100);
  const read = (now = 101) => readWorkerSpecialAimPreview(G,me,'tentaMissiles',now);
  assert.equal(read().launching,true);
  assert.deepEqual(read().rows.map(r=>actors.indexOf(r.actor)),[1,2,3,4,5]);
  assert.equal(read(100+SPECIAL_AIM_VIEW_TTL_MS),null);
  G.game.R._contextLost=true; assert.equal(read(),null);
  G.game.R._contextLost=false; assert.ok(read());
  me.specialActive.activation+=1; assert.equal(read(),null);
  G.match=round(me,actors); assert.equal(read(),null);
  clearWorkerSpecialAimPreview(match);assert.equal(readWorkerSpecialAimPreview({match},me,'tentaMissiles',101),null);
});

const extras = `
 export { packWorkerSpecialAimPreview, applyWorkerSpecialAimPreview, readWorkerSpecialAimPreview }
   from './patches/splatoon3/runtime/match-special-aim-preview.mjs';
 export { tentaMissilesLockRowsForVfx, superChumpLandingPreview } from './patches/splatoon3/runtime/all-specials.mjs';
 export { specialVfxDirector } from './patches/splatoon3/runtime/special-vfx.mjs';
`;
async function world(id){
  const f=await fixture({fullRuntime:true,realProjectiles:true,extraExports:extras});
  const {G,THREE}=f, api=f.installedRuntime;G.scene=new THREE.Scene();G.projectiles=new api.Projectiles(G.scene);
  const fx=G.fx=new api.FX(G.scene,{quality:'low'});fx.setCollider(()=>null);
  G.camera=new THREE.PerspectiveCamera(60,16/9,.1,300);
  G.camera.position.set(0,4,-8);G.camera.lookAt(0,1,6);G.camera.updateMatrixWorld(true);
  G.physics={los:()=>true,segment:(_a,_b,h)=>{h.hit=false;return h;},
    raycast:(a,d,max,h)=>{h.hit=false;if(d.y< -1e-6&&a.y>=0&&a.y/-d.y<=max){
      const t=a.y/-d.y;h.hit=true;h.point.copy(a).addScaledVector(d,t);h.point.y=0;h.normal.set(0,1,0);h.dist=t;
    }return h;}};
  const a=f.make('shooter');a.isLocal=true;a.aimDir.set(0,0,1);a.aimYaw=0;a.aimPoint=a.pos.clone().add(new THREE.Vector3(0,0,20));
  const n=G.match;n.local=a;n.actors=G.actors;n.state="playing";
  a.weapon={...a.weapon,special:id,specialCost:200};a.special=200;
  const send=()=>f.packWorkerSpecialAimPreview(n,G.actors,api,f.tentaMissilesLockRowsForVfx,f.superChumpLandingPreview);
  return {f,G,api,a,fx,send,d:f.specialVfxDirector(fx),m:n};
}
function domFixture() {
  const el=(tag) => ({tag,children:[],style:{},props:{},appendChild(c){this.children.push(c);c.parentNode=this;},
    setAttribute(key,val){this.props[key]=String(val);},remove(){this.parentNode?.children.splice(this.parentNode.children.indexOf(this),1);}});
  const markerLayer=el('layer');markerLayer.getBoundingClientRect=()=>({left:15,top:20});
  return {doc:{createElementNS:(_ns,tag)=>el(tag)},markerLayer,
    domElement:{getBoundingClientRect:()=>({left:115,top:70,width:360,height:200})}};
}

test('real locked actors produce two inside and one outside SVG bracket using the live canvas rectangle', async () => {
 const sim=await world('tentaMissiles'), screen=await world('tentaMissiles');
 for(const realm of [sim,screen]){
   for(const [x,z] of [[-.5,14],[.75,16],[16,14]]){
      const rival=realm.f.make('shooter');rival.team=1;rival.pos.set(x,0,z);rival.hp=1e6;
   }
 }
 sim.a._startSpecial();sim.a._updateSpecial(advance);
 const view=structuredClone(sim.send());
 assert.equal(view[3].length,2);assert.equal(view[4].length,3);
 const {doc,markerLayer,domElement}=domFixture();
 screen.f.context.document=doc;
 screen.G.hud={markerLayer};
 screen.G.renderer={domElement};
 // Only a presentation token is present on the page, no duplicated gameplay state.
 screen.m._simulationOwner={ownsJumpAim:true};
 screen.a.specialActive={id:'tentaMissiles',activation:3};
 assert.equal(screen.f.tentaMissilesLockRowsForVfx(screen.api,screen.a),null);
 screen.f.applyWorkerSpecialAimPreview(screen.m,view,screen.f.THREE);
 screen.fx.update(advance,screen.G.camera);
 const t=screen.d.tracks.get(screen.a), h=t.d.hud;
 assert.ok(h);assert.equal(h.brackets.length,2);assert.equal(h.outsideBrackets.length,1);
 assert.deepEqual([h.cx,h.cy],[280,150]);
 assert.ok(Math.abs(h.radius-100*140/360)<1e-12);
 screen.f.applyWorkerSpecialAimPreview(screen.m,null,screen.f.THREE);
 screen.fx.update(advance,screen.G.camera);
 assert.equal(h.svg.style.display,'none');
 screen.fx.clear();
 // Even with a real, lingering private activation, Worker ownership must
 // keep a missing/expired receipt from consulting the page's fallback.
 screen.a.special=null; screen.a.specialActive=null; screen.a.special=200;
 screen.a._startSpecial(); screen.a._updateSpecial(advance);
 assert.ok(screen.f.tentaMissilesLockRowsForVfx(screen.api,screen.a));
 screen.fx.update(advance,screen.G.camera);
 assert.equal(screen.d.tracks.get(screen.a).d.hud,undefined);
 screen.m._simulationOwner=undefined; // Worker OFF reads the same existing local owner
 screen.fx.update(advance,screen.G.camera);
 assert.ok(screen.d.tracks.get(screen.a).d.hud);
 screen.fx.clear();
});

test('real Chump preview on the page shows all 12 authoritative targets without an action state', async () => {
 const sim=await world('superChump'), screen=await world('superChump');
 sim.a._startSpecial();sim.a._updateSpecial(advance);
 const direct=sim.f.superChumpLandingPreview(sim.api,sim.a);
 assert.equal(direct.positions.length,12);
 const view=structuredClone(sim.send());
 assert.equal(view[1].length,39);
 screen.m._simulationOwner={ownsJumpAim:true};
 screen.a.specialActive={id:'superChump',activation:3};
 assert.equal(screen.f.superChumpLandingPreview(screen.api,screen.a),null);
 screen.f.applyWorkerSpecialAimPreview(screen.m,view,screen.f.THREE);
 screen.fx.update(advance,screen.G.camera);
 const t=screen.d.tracks.get(screen.a);
 assert.equal(t.d.marks.length,12);
 assert.deepEqual(Array.from(t.d.preview.positions,p=>Array.from(p.toArray())),Array.from(direct.positions,p=>Array.from(p.toArray())));
 screen.f.applyWorkerSpecialAimPreview(screen.m,view,screen.f.THREE,performance.now()-SPECIAL_AIM_VIEW_TTL_MS-1);
 screen.fx.update(advance,screen.G.camera);
 assert.equal(t.d.center.v[11],0);
 assert.ok(t.d.marks.every(r=>r.v[11]===0));
 screen.fx.clear();
});

test('the actual ordinary frame sends aim without a profiler, and never adds an idle field', () => {
  const source = readFileSync(new URL('../runtime/match-simulation.mjs', import.meta.url),'utf8');
  const frame = source.slice(source.indexOf('function frame('), source.indexOf('export function listen('));
  const local = { isLocal:true, alive:true, team:0, specialFrac:()=>0 };
  const foe = { alive:true, team:1 };
  const m = { local, actors:[], state:'playing' };
  const paint = { _workerDirty: new Set(), counts:[0,0] };
  const G = { match:m, actors:[local,foe], rig:{}, input:{}, paint,
    projectiles:{ list:[], bombs:[], inkFlight:{time:0} } };
  let payload, reads=0;
  const writer = runInNewContext(frame + '\nframe;', {
    G, self:{postMessage(row){payload=structuredClone(row);}}, verify:false, deadline:null, events:[],
    wakes:new Set(), beginAtlas(){}, resetAtlas(){}, finishAtlas:()=>new Float64Array(),
    step(){}, dirtyCells:()=>new Uint32Array(), fields(o){return o;}, snapshotWeaponCanopies(){}, snapshotWorkerWorldModels, snapshotFlyingEffects, shotId:p=>p.id,
    specialGaugeFraction(){}, specialAimApi:{}, packWorkerSpecialAimPreview,
    tentaMissilesLockRowsForVfx(){ reads++; const row={ actor:foe,x:.1,y:.2 };
      return {limit:.4,launching:false,rows:[row],allEnemies:[row]}; },
    superChumpLandingPreview(){throw Error('not selected');},
    performance,
  });
  writer([{id:1,count:1}]);
  assert.equal(reads,0);
  assert.equal(Object.hasOwn(payload,'specialAimPreview'),false);
  assert.equal(Object.hasOwn(payload,'worldModels'),false);
  assert.equal(Object.hasOwn(payload,'flyingEffects'),false);
  local.specialActive={id:'tentaMissiles'};
  writer([{id:2,count:1}]);
  assert.deepEqual(payload.specialAimPreview,[1,.4,false,[[1,.1,.2]],[[1,.1,.2]]]);
  assert.equal(payload.workerTimeline,undefined);
  writer([{id:3,count:1}],[],0,'test');
  assert.deepEqual(payload.specialAimPreview,[1,.4,false,[[1,.1,.2]],[[1,.1,.2]]]);
  assert.equal(payload.workerTimeline.token,'test');
  assert.equal(reads,2);
});
