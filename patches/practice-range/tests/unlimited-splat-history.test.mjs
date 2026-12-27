import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeRealm, rangeWorld } from './harness.mjs';

const input = { mobile: null, mouse: {dx:0,dy:0}, down:()=>false, wasPressed:()=>false, padButton:()=>false, padValue:()=>0, padPressed:new Set(), padStick(){}, pad:null };
const rig = { yaw:0,pitch:0,mode:'follow',follow(){} };
const R = await rangeRealm({productionComposition:true});
R.installPracticeRange(class { async boot(){} _buildWorld(){} _updateHud(){} });

test('an unlimited Practice Range keeps target and sparring results without retaining retired actors in match history', () => {
 const {G, Match, Character, SparringBots} = R;
 rangeWorld(R);
 const m = new Match({range:true,rangeHeadless:true,duration:180,difficulty:'normal',mode:'turf',weapon:'shooter',
   CharacterClass:Character,rig,input,noBots:true});
 G.match=m;
 m.setup();m.start();
 let botMaterialDisposals=0;
 try {
   const s=m.range, target=s.targets.find(a=>a.rangeTarget.kind==='standard'), local=m.local;
   assert.equal(m.duration, Infinity);
   const avatar=target.character, actorCount=m.actors.length;
   const lethal = victim => {
     assert.equal(victim.damage(victim.hp+10,local,'shooter'),true);
     assert.equal(victim.alive,true,'lethal admission waits one fixed step');
     G.time+=1/60; victim.update(1/60);
     assert.equal(victim.alive,false);
   };
   for(let i=0;i<72;i++){
     lethal(target);
     assert.equal(target.rangeTarget.combo.done,true);
     assert.ok(Math.abs(target.respawnTimer-R.REINFLATE_TIME)<=1/60+1e-9);
     target.respawn();
     assert.equal(target.alive,true);
     assert.equal(target.character,avatar);
   }
   assert.equal(target.rangeTarget.deaths,72);
   assert.equal(s.log.length,64);
   assert.equal(s.last.target,target);
   assert.equal(local.stats.splats,72);
   const sp=s.sparring=new SparringBots(s);
   for(let i=0;i<12;i++){
     const bot=sp.spawn({behavior:'static',weapon:'shooter'});
     bot.character.mats.skin.addEventListener('dispose',()=>botMaterialDisposals++);
     lethal(bot);
     assert.equal(sp.readout().splats,1);
     assert.ok(Math.abs(bot.respawnTimer-R.SPARRING_RESPAWN)<=1/60+1e-9);
     sp.removeAll();
     assert.equal(bot.character.root.parent,null);
     assert.equal(m.actors.length,actorCount);
   }
   assert.equal(local.stats.splats,84);
   assert.equal(botMaterialDisposals,12);
   const retired = m.events.filter(e=>e.victim?.sparring && !m.actors.includes(e.victim));
   assert.equal(retired.length,0,'a match that never ends must not keep its retired Bot/Character graph');
   assert.equal(m.events.length,0,'ordinary match result/A-B history is not used by the Range');
 } finally { m.dispose(); G.match=null; }
 assert.equal(m.events.length,0);
});

test('ordinary finite-match history preserves exact time, order, victor/victim identity and cause; attract stays empty', () => {
 const a={}, b={}; const m=new R.Match({mode:'turf',duration:180});
 m.time=150; m._onSplatted({victim:a,attacker:b,cause:'weapon'});
 m.time=125.75; m._onSplatted({victim:b,attacker:a,cause:'water'});
 assert.deepEqual(Array.from(m.events,e=>[e.t,e.victim,e.attacker,e.cause]),[[30,a,b,'weapon'],[54.25,b,a,'water']]);
 const backdrop=new R.Match({duration:180,attract:true});
 backdrop._onSplatted({victim:a,attacker:b,cause:'weapon'});
 assert.equal(backdrop.events.length,0);
});
