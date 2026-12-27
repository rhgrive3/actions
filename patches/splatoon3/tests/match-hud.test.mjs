import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fixture, compose } from './match-hud-fixture.mjs';
import { presentResultPodium } from '../../local-quality/result-continuation.mjs';
import {sampleRespawnCountdown} from '../runtime/respawn-lifecycle.mjs';
import { adaptWeaponCatalog } from '../weapon-catalog-adapter.mjs';
import { normalizeQueueProfile, settleProgression } from '../../network-replication/queue-recovery.mjs';
import { WEAPONS } from '../../../inkwave-public/src/config.js';
const ROOT=new URL('../../../',import.meta.url);
const composed=rel=>compose(rel,fs.readFileSync(new URL('inkwave-public/'+rel,ROOT),'utf8'));
function section(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a);assert.ok(a>=0&&b>a,start);return s.slice(a,b);}
const plain=x=>JSON.parse(JSON.stringify(x));
const STEP=1/60;

for(const team of [0,1]) test(`#112/#886 actual top status HUD hides both teams timers (local team ${team})`,async()=>{
 const f=await fixture(),local=f.make(),ally=f.make(),enemy=f.make();local.team=ally.team=team;enemy.team=1-team;
 ally.alive=enemy.alive=false;ally.respawnTimer=2.3;enemy.respawnTimer=7.2;
 const m=Object.create(f.Match.prototype);Object.assign(m,{local,actors:[local,ally,enemy]});
 let summary=m.teamSummary(team);assert.equal(summary[1].players[0].respawn,null);assert.equal(summary[0].players[1].respawn,null);
 const node=()=>({style:{},classList:{values:new Map(),add(){},remove(){},toggle(k,v){this.values.set(k,v);}},animate(){},querySelector(k){return this.parts[k]||(this.parts[k]=node());},parts:{}});
 const squads=Array.from({length:2},()=>Object.assign(node(),{children:Array.from({length:4},node),dataset:{}}));
 const hud=Object.create(f.HUD.prototype);Object.assign(hud,{_L:{},squads,_restart(){},_actorFor:()=>null});
 hud._updSquads(summary);
 assert.equal(squads[0].children[1].querySelector('.iw-sq__n').textContent,'');
 assert.equal(squads[0].children[1].querySelector('.iw-sq__ring circle').style.display,'none');
 const opposite=squads[1].children[0];assert.equal(opposite.querySelector('.iw-sq__n').textContent,'');assert.equal(opposite.querySelector('.iw-sq__ring circle').style.display,'none');
 assert.equal(opposite.querySelector('.iw-sq__ring circle').style.animationDuration,undefined);
 // Defense in depth: an old/raw summary still cannot disclose its numeric timer.
 summary[1].players[0].respawn=.9;summary[0].players[1].respawn=12.2;hud._L={};hud._updSquads(summary);assert.equal(opposite.querySelector('.iw-sq__n').textContent,'');assert.equal(squads[0].children[1].querySelector('.iw-sq__n').textContent,'');
 const pooledSummary=summary, pooledEnemy=summary[1].players[0];
 enemy.respawnTimer=.1;summary=m.teamSummary(team);assert.equal(summary,pooledSummary);assert.equal(summary[1].players[0],pooledEnemy);assert.equal(pooledEnemy.respawn,null);
 enemy.alive=true;enemy.special=enemy.specialCost();summary=m.teamSummary(team);hud._updSquads(summary);
 assert.equal(opposite.classList.values.get('is-dead'),false);assert.equal(opposite.classList.values.get('is-ready'),true);
 // Reusing the same actor scalar snapshot across a viewer/roster change must overwrite an old allied timer.
 enemy.alive=false;enemy.respawnTimer=6;m.local=enemy;summary=m.teamSummary(1-team);assert.equal(summary[0].players[0],pooledEnemy);assert.equal(pooledEnemy.respawn,null);m.local=local;m.teamSummary(team);assert.equal(pooledEnemy.respawn,null);
});

test('#112 pause snapshot and roster refresh cannot reveal opponents remaining seconds',async()=>{
 const f=await fixture(),local=f.make(),enemy=f.make();local.team=1;local.isLocal=true;enemy.team=0;enemy.alive=false;enemy.respawnTimer=7.4;
 f.G.match={local,actors:[local,enemy],time:100,duration:90};
 const source=composed('src/ui/menus.js'),body=section(source,'  _matchSnapshot() {','  _scr_pause() {');
 const Menus=vm.runInNewContext(`class Menus{${body}};Menus`,{G:f.G,toHex:x=>x,console});
 const menu=new Menus();menu._accent=()=>['a','b'];menu._accentNames=()=>['A','B'];assert.equal(menu._matchSnapshot().players[1].respawn,null);
 const keys=menu._matchSnapshot().players.map(p=>p.key);
 const refresh=section(source,'      for (const r of rosterRows) {','    };\n    refresh(snap);');
 const row=()=>({classList:{toggle(){}}});const rosterRows=[keys[1],keys[0]].map(key=>({key,sig:'',row:row(),st:{}}));
 vm.runInNewContext(refresh,{rosterRows,me:{team:1},DEATH_ICON:'x',SQUID:'s',s:{players:[{key:keys[1],team:0,alive:false,respawn:7.4},{key:keys[0],team:1,alive:false,respawn:3.2}]}});
 assert.equal(rosterRows[0].st.innerHTML,'<span class="iw-st iw-st--dead"><i>x</i></span>');assert.match(rosterRows[1].st.innerHTML,/>4s</);
});

function pauseRosterFixture() {
 const source=composed('src/ui/menus.js');
 const body=section(source,'  _matchSnapshot() {','  // ================================================================ SCREEN: results');
 const node=(tag,attrs,...children)=>{
  const classes=new Set((attrs?.class||'').split(' '));
  return {tag,children:children.flat(Infinity).filter(Boolean),innerHTML:attrs?.html,replacements:0,
   replaceChildren(...next){this.children=next;this.replacements++;},
   style:{setProperty(){}},classList:{add:(...ns)=>ns.forEach(n=>classes.add(n)),contains:n=>classes.has(n),toggle:(n,on)=>on?classes.add(n):classes.delete(n)}};
 };
 const actor=(team,weapon,alive,respawn,special,isLocal=false)=>({name:'Player',team,weaponId:weapon,alive,respawnTimer:respawn,ready:special,isLocal,specialReady(){return this.ready;},specialFrac(){return this.ready?1:0;}});
 const local=actor(1,'shooter',false,3,false,true),ally=actor(1,'roller',true,0,true),rival=actor(0,'charger',false,7,false);
 const match={local,actors:[local,ally,rival],time:90,duration:180};
 const menu=new (vm.runInNewContext('class Menus{'+body+'};Menus',{
   G:{netm:{},match},h:node,toHex:x=>x,GLYPHS:{},fmtTime:String,fmtInt:String,clamp:x=>x,colorVars(){},weaponIcon:x=>x,specialIcon:x=>x,
   tr:x=>x,splatSVG:()=>'',DEATH_ICON:'Death',SPLAT_ICON:'Splat',SQUID:'Squid',
 }))();
 Object.assign(menu,{_accent:()=>['a','b'],_accentNames:()=>['A','B'],_btn:o=>node('button',o),_panel:(cls,...kids)=>node('div',{class:cls},...kids),
   _diffs:()=>({}),_weapons:()=>({shooter:{special:'shooter-special'},roller:{special:'roller-special'}}),_controlsList:()=>null,_prompts:()=>null});
 const view=menu._scr_pause(), flatten=n=>!n||typeof n!=='object'?[]:[n,...n.children.flatMap(flatten)];
 const find=cls=>flatten(view.el).find(n=>n.classList.contains(cls));
 const rows=()=>flatten(view.el).filter(n=>n.classList.contains('iw-rrow'));
 const state=()=>rows().map(r=>r.children.at(-1).innerHTML);
 return {actor,match,menu,local,ally,rival,view,find,rows,state};
}

test('pause roster composition fails closed when either the membership or identity connection drifts',()=>{
 const raw=fs.readFileSync(new URL('inkwave-public/src/ui/menus.js',ROOT),'utf8');
 for (const entry of [
  ["    const teams = h('div', { class: 'iw-pteams' }, roster(0), roster(1));", /reconcile roster membership/],
  ["        const p = s.players.find((x) => x.name === r.name && x.team === r.team);", /read state by actor token/],
 ]) {
  const [anchor, expected]=entry;
  for (const replacement of ['', anchor+'\n'+anchor]) {
   assert.throws(()=>compose('src/ui/menus.js',raw.replace(anchor,replacement)),expected);
  }
 }
});

test('actual pause screen keeps the same-name roster rows bound to each actor through a reorder and refresh',()=>{
 const {match,local,ally,rival,view,find,rows,state}=pauseRosterFixture();
 const initial=rows(),teams=find('iw-pteams');
 assert.equal(initial.length,3);
 let [enemy,first,second]=state();
 assert.doesNotMatch(enemy,/7s/);assert.match(first,/3s/);assert.match(second,/roller-special.*READY/);
 const mounts=teams.replacements;
 Object.assign(local,{alive:true,ready:true});Object.assign(ally,{alive:false,respawnTimer:4});
 match.actors=[ally,rival,local];view.tick(.25);
 [enemy,first,second]=state();assert.match(first,/shooter-special.*READY/);assert.match(second,/4s/);
 rows().forEach((row,i)=>assert.equal(row,initial[i],'preserve node identity despite actor array reorder'));
 assert.equal(teams.replacements,mounts);
 assert.equal(ally.respawnTimer,4);assert.equal(local.ready,true);
});

test('actual pause roster rebuilds on same-name and same-slot replacement, removal and later addition without replacing the clock',()=>{
 const {actor,match,menu,local,ally,rival,view,find,rows,state}=pauseRosterFixture();
 ally.slot=2;rival.slot=1;
 const originalRows=rows(), teams=find('iw-pteams'),clock=find('iw-pclock__num');
 const mounts=teams.replacements;
 const substitute=Object.assign(actor(1,'charger',false,5.2,false),{slot:2});
 const nextRival=Object.assign(actor(0,'roller',false,11.5,false),{slot:1});
 match.actors=[local,substitute,nextRival];match.time=89;view.tick(.25);
 assert.equal(rows().length,3);
 assert.match(state()[2],/6s/,'the replacement gets its own countdown, not the departed actor’s READY');
 assert.doesNotMatch(state()[2],/READY/);
 assert.ok(!rows().includes(originalRows[2]),'old READY row is gone');
 assert.equal(teams.replacements,mounts+1,'both rosters reconcile once');
 assert.doesNotMatch(state()[0],/12s/,'no opposing countdown even after replacement');
 assert.equal(menu._matchSnapshot().players.find(p=>p.team===0).respawn,null);
 assert.equal(find('iw-pclock__num'),clock);assert.equal(clock.textContent,'89');

 match.actors=[local,nextRival];view.tick(.25);
 assert.equal(rows().length,2);assert.equal(teams.replacements,mounts+2);
 match.actors=[];view.tick(.25);
 assert.equal(rows().length,0,'an empty live roster must not resurrect demo actors');
 assert.equal(teams.children.length,2);assert.equal(teams.replacements,mounts+3);
 match.actors=[local,ally,rival];view.tick(.25);
 assert.equal(rows().length,3);assert.match(state()[2],/roller-special.*READY/);
 assert.doesNotMatch(state()[0],/7s/);assert.equal(teams.replacements,mounts+4);
 const restored=rows();for(let i=0;i<8;i++)view.tick(.25);
 rows().forEach((row,i)=>assert.equal(row,restored[i]));
 assert.equal(teams.replacements,mounts+4);assert.equal(find('iw-pclock__num'),clock);
});

test('#300 real activation counts survive owner snapshots and authoritative results without duplicate counting',async t=>{
 const f=await fixture(),a=f.make();a.nid=7;a.owner='owner';a.isLocal=true;
 a.special=a.specialCost();a.intent.special=false;f.tick(a);assert.equal(a.stats.specials,0,'filled gauge is not use');
 for(let i=0;i<3;i++){a.intent.special=false;f.tick(a);a.special=a.specialCost();a.specialActive=null;a.intent.special=true;f.tick(a);a.specialActive=null;}
 assert.equal(a.stats.specials,3);a.special=0;a.intent.special=false;f.tick(a);a.intent.special=true;f.tick(a);assert.equal(a.stats.specials,3,'blocked input is not use');
 // The HUD fixture emits no projectile objects; expose its empty collections for native disposal.
 Object.assign(f.G.projectiles,{list:[],bombs:[],clouds:[],beams:[],sights:new Map()});
 let packet;const sender=new f.NetMatch({myId:'owner',isHost:false,tr:{broadcast:d=>{packet=plain(d);}}},{});t.after(()=>sender.dispose());sender.bind({actors:[a],state:'playing',time:180});sender._sendTick();assert.equal(packet.a[0][22],3);
 const remote=f.make();Object.assign(remote,{nid:7,owner:'owner',remote:true,net:{buf:[]}});const host=new f.NetMatch({myId:'host',hostId:'host',isHost:true},{});host.byNid.set(7,remote);
 t.after(()=>host.dispose());
 // A staged actor alone does not admit owner snapshots before the real bind lifecycle.
 packet.ts=1;host._tick('owner',packet);assert.equal(remote.stats.specials,0);assert.equal(host.stats.in,0);assert.equal(host.peers.size,0);assert.equal(remote.net.buf.length,0);
 host.bind({actors:[remote],state:'playing',time:180});
 packet.ts=1;host._tick('intruder',packet);assert.equal(remote.stats.specials,0);assert.equal(remote.net.buf.length,0,'foreign owner cannot update this actor');const beforeOwner=host.stats.in;host._tick('owner',packet);assert.equal(remote.stats.specials,3);
 assert.equal(host.stats.in,beforeOwner+1);assert.equal(host.peers.get('owner').lastTs,1);assert.equal(remote.net.buf.length,1,'real owner snapshot was admitted, not bypassed');
 host._tick('owner',packet);assert.equal(remote.stats.specials,3);packet.ts=.9;packet.a[0][22]=2;host._tick('owner',packet);assert.equal(remote.stats.specials,3);
 let result;host.match={actors:[remote]};host._sendNow=d=>{result=plain(d);};host.sendResult({coverage:[.6,.4],winner:0});assert.deepEqual(result.specialCounts,[[7,3]]);assert.equal(result.st[0].length,7,'legacy stat tuple left for assist owner');
 const guest=new f.NetMatch({myId:'guest',isHost:false},{}),actor=f.make();guest.byNid.set(7,actor);guest.match={time:1,setState(s){this.state=s;}};guest._result(result);assert.equal(actor.stats.specials,3);
 guest._result({...result,specialCounts:[[7,1]]});assert.equal(actor.stats.specials,3,'stale result cannot erase known own count');
 for(const bad of [-1,1.5,null,'9']){guest._result({...result,specialCounts:[[7,bad]]});assert.equal(actor.stats.specials,3);}
 for(const malformed of [{}, 'invalid', [null], [{}], [[7]], [42]]){guest.match={time:77,setState(s){this.state=s;}};guest._result({...result,specialCounts:malformed});assert.equal(actor.stats.specials,3);assert.equal(guest.match.time,0,'malformed optional counts do not stop the native result');}
 delete result.specialCounts;guest._result(result);assert.equal(actor.stats.specials,3,'older peer result does not erase known count');
});

test('#300 actual judge result payload carries all players specials without changing XP, ordering or other stats',async()=>{
 const f=await fixture(),a=f.make(),b=f.make(),enemy=f.make();a.isLocal=true;enemy.team=1;
 [a,b,enemy].forEach((x,i)=>{x.stats={turf:100+i,splats:2+i,assists:i,deaths:i,specials:i*2};});
 const code=section(composed('src/main.js'),'  async _judge() {','\n  _fade(to, ms)');let output;
 const G={teamHex:['a','b'],teamColors:['a','b'],netm:null,net:null};
 const Game=vm.runInNewContext(`class Game{${code}};Game`,{G,presentResultPodium,turfExperience:f.turfExperience,TEAM_NAMES:['A','B'],PROGRESSION:f.PROGRESSION,WEAPONS,normalizeQueueProfile,settleProgression,saveJSON(){},setTimeout:()=>0});
 const game=new Game(),m={local:a,actors:[a,b,enemy],state:'judge',result:{coverage:[.6,.4],winner:0},setState(s){this.state=s;}};
 Object.assign(game,{match:m,profile:{level:1,xp:0,matches:0,wins:0,totalTurf:0},palette:{},mapDef:{name:'test'},rig:{overview(){}},hud:{judge:()=>Promise.resolve(),setVisible(){}},showcase:{showResults(){}},menus:{showResults:d=>{output=d;},show(){}}});
 await game._judge();assert.deepEqual(plain(output.players.map(p=>p.specials)),[0,2,4]);assert.deepEqual(plain(output.players.map(p=>p.turf)),[100,101,102]);assert.deepEqual(plain(output.players.map(p=>p.splats)),[2,4,6]);assert.equal(output.xp.gained,f.turfExperience(100,true).total);
});

test('#300 actual Turf table source renders a fourth statistic, including zero, and keeps Boss table untouched',()=>{
 const source=composed('src/ui/menus.js'),raw=adaptWeaponCatalog('src/ui/menus.js',fs.readFileSync(new URL('inkwave-public/src/ui/menus.js',ROOT),'utf8'));
 const code=section(source,'    // ---- team tables with count-ups','    // ---- boss: the squad ranked');
 const h=(tag,props,...children)=>({tag,props,children:children.flat(Infinity)}),players=[{team:0,turf:5,splats:1,deaths:2,specials:0,name:'a',weapon:'shooter',_aw:[]},{team:0,turf:4,splats:2,deaths:1,specials:3,name:'b',weapon:'shooter',_aw:[]}];
 const render=vm.runInNewContext(`(function(){${code};return {node:table(0),rowFx};})`,{h,players,names:['A','B'],TEAM_NAMES:['A','B'],winTeam:0,GLYPHS:{crown:'',drop:''},SPLAT_ICON:'',DEATH_ICON:'',weaponIcon:()=>''});
 const result=render.call({_weapons:()=>({shooter:{kind:'shooter'}})});
 assert.deepEqual(plain(result.rowFx.map(r=>r.waits[2].children[0])),['0','3']);assert.ok(result.rowFx.every(r=>r.waits.length===3));
 const start='    // ---- boss: the squad ranked',end='    // ---- ';const a=source.indexOf(start),b=raw.indexOf(start);
 assert.equal(source.slice(a,source.indexOf(end,a+start.length)),raw.slice(b,raw.indexOf(end,b+start.length)),'Boss statistics unchanged after independent catalog icon routing');
});

test('30/60/120Hz schedules preserve special counters and true shortage event ticks',async()=>{
 let expected;
 for(const hz of [30,60,120]) {
  const f=await fixture(),a=f.make();a.isLocal=true;const clock=new f.FixedClock(),rows=[];let ticks=0,warnings=0;
  f.on('lowink',({actor})=>{if(actor===a)warnings++;});
  for(let frame=0;frame<hz*3;frame++)clock.advance(1/hz,dt=>{
    a.specialActive=null;a.intent.special=ticks%60===0;if(a.intent.special)a.special=a.specialCost();
    a.ink=ticks%30<15?0:5;a.lastFire=0;a.intent.fire=true;a.update(dt);
    rows.push([a.stats.specials,warnings]);ticks++;
  });
  assert.equal(a.stats.specials,3);assert.ok(warnings>0);if(expected)assert.deepEqual(rows,expected);else expected=rows;
 }
});

test('90-second user-selected Turf and existing 180-second Turf durations remain valid',async()=>{
 const f=await fixture();for(const duration of [90,180]){const m=new f.Match({duration});assert.equal(m.duration,duration);assert.equal(m.time,duration);}
 assert.deepEqual(plain(f.MATCH.durations),[90,180]);
});

test('#886 snapshot avoids exact dead-player timers for both views and keeps pooled identity',async()=>{
 const f=await fixture(),a=f.make(),b=f.make();a.team=0;b.team=1;a.alive=b.alive=false;
 for(const actor of [a,b])Object.defineProperty(actor,'respawnTimer',{get(){throw Error('top HUD read authoritative respawn seconds');}});
 const m=Object.create(f.Match.prototype);Object.assign(m,{local:a,actors:[a,b]});
 const first=m.teamSummary(0),p0=first[0].players[0],p1=first[1].players[0];p0.respawn=77;p1.respawn=88;
 for(const online of [false,true]){f.G.netm=online?{match:m}:null;for(const team of [0,1]){m.local=team?b:a;const row=m.teamSummary(team);assert.equal(row[0].players[0],team?p1:p0);assert.equal(row[1].players[0],team?p0:p1);for(const t of row)for(const p of t.players){assert.equal(p.respawn,null);assert.equal(p.alive,false);}}}
});
test('#886 local respawn overlay keeps its own native numeric countdown',()=>{
 const source=composed('src/ui/hud.js'),method=section(source,'  showSplatted(', '\n  hideSplatted(');
 const h=(tag,attrs,...children)=>({tag,attrs,children,textContent:children.filter(c=>typeof c==='string').join(''),animate(){},querySelector(){return {style:{}};}});
 const Hud=vm.runInNewContext(`class Hud{${method}};Hud`,{h,Math,richText:x=>x,splatSVG:()=>'',colorVars(){},toHex:x=>x,BUMP:{},sampleRespawnCountdown});
 const hud=Object.assign(new Hud(),{_kills:{lastKiller:null},_fxTime:0,el:{prepend(){}},splatLayer:{appendChild(){}},hideSplatted(){},_snd(){},_addFx(name,fn){this.fx=fn;}});
 hud.showSplatted({respawn:6.2});assert.equal(hud._splatted.num.textContent,'7');hud._fxTime=1.5;hud.fx();assert.equal(hud._splatted.num.textContent,'5');hud._fxTime=6.2;hud.fx();assert.equal(hud._splatted.num.textContent,'GO');
});
