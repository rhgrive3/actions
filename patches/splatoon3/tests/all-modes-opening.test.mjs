import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';

const path = new URL('../../../inkwave-public/src/main.js', import.meta.url);
const main = adaptBuildSource('src/main.js', readFileSync(path, 'utf8'));
const method = main.slice(main.indexOf('  _intro() {'), main.indexOf('\n  pause() {'));
const enter = new Function('beginTurfIntro','G','THREE','return ({'+method+'})._intro;');

async function setup() {
  const f = await fixture({ fullRuntime:true, productionComposition:true,
    extraExports: `export { Match } from './inkwave-public/src/game/match.js';
    export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
    export { BossMode, BOSS_MODE } from './inkwave-public/src/boss/bossMode.js';
    export { beginTurfIntro } from './patches/splatoon3/runtime/turf-intro-camera.mjs';` });
  const Base = f.make().character.constructor;
  class Character extends Base {
    constructor(opts) { super(opts); this.root = new f.THREE.Group(); }
    update() {}
  }
  return { ...f, Character };
}
function enterMatch(f, mode, mapId, opts={}) {
  const { G, THREE } = f, ticks = [], cues = [];
  G.scene = new THREE.Scene();
  G.level = new f.Level(f.MAP_LAYOUTS[mapId]);
  G.physics = new f.Physics(G.level);
  G.audio = { play: cue => cues.push(cue) };
  const camera = new THREE.PerspectiveCamera(55,16/9,.1,500);
  const rig = new f.CameraRig(camera);
  // Count the existing live boundary in actual Match.update. Boss internals
  // keep their procedural actor/AI; the test only observes their update hook.
  class BossMode {
    constructor(m) { this.match=m; this.boss = {pos:new THREE.Vector3(2,0,0),yaw:Math.PI}; }
    update(dt) { ticks.push([this.match.state,dt]); }
    dispose() {}
  }
  const m = G.match = new f.Match({
    mode, duration: mode === 'boss' ? 240 : 180, difficulty:'normal', weapon:'shooter',
    CharacterClass:f.Character, input:{}, rig, bossModule:{BossMode,BOSS_MODE:{squad:8,intro:7.2}}, ...opts,
  });
  m.setup();
  // Keep AI and all rules out of this launch-only test after the launch gate,
  // while still using real actor integrations and the actual stage collision.
  for (const a of m.actors) if (a.bot) a.bot.update=()=>{};
  const game = { match:m, rig, _matchFlow:{}, _playMusic:cue=>cues.push(cue),
    hud:{setVisible:v=>cues.push(v),banner:cue=>cues.push(cue)} };
  const off = f.on('match:state', ({state,match}) => {
    if (match !== m) return;
    if (state === 'intro') enter(f.beginTurfIntro,G,THREE).call(game);
    if (state === 'playing' && m.local) rig.follow(m.local,true);
  });
  m.start();
  let frame = 0;
  const step = () => { frame++; G.time+=1/60; m.update(1/60); rig.update(1/60); };
  const until = n => { while(frame<n) step(); };
  return {m,rig,cues,ticks,until,stop(){off();m.dispose(); G.audio=null;}};
}
const posKey = p => [p.x,p.y,p.z].map(x=>x.toFixed(6)).join(',');
test('all PvP rules on an authored legacy stage reuse Turf GO, collision-backed pods and unchanged respawn policy', async()=>{
  const f=await setup();
  for (const mode of ['turf','zones','tower','rainmaker','clams']) {
    const flow=enterMatch(f,mode,'tidewater');
    const {m,rig,until,cues}=flow;
    try {
      assert.equal(m.mode,mode); assert.equal(m.actors.length,8);
      assert.ok(!f.G.level.native);
      assert.ok(m.actors.every(a=>a.s3.squidSpawn?.initial && a.s3.squidSpawn.target), mode);
      const initial=m.actors.map(a=>posKey(a.pos));
      until(209); assert.equal(rig._turfIntro.shot.name,'opponent');
      until(436); assert.equal(rig._turfIntro.shot.name,'spawn');
      assert.equal(cues.filter(x=>x==='ready').length,2,'one sound and one banner');
      until(577); assert.equal(m.state,'intro'); assert.equal(m.time,mode==='turf' ? 180 : 300);
      assert.deepEqual(m.actors.map(a=>posKey(a.pos)),initial);
      until(578); assert.equal(m.state,'playing');
      assert.ok(m.actors.every(a=>a.s3.squidSpawn?.phase==='flight'),mode);
      until(650); assert.ok(m.actors.every(a=>a.alive && a.grounded && !a.s3.squidSpawn),mode);
      const local=m.local; local.splat(null); local.respawn();
      assert.equal(!!local.s3.squidSpawn,mode==='turf','legacy ranked death respawn stays unchanged');
    } finally {flow.stop();}
  }
});
test('1v1 and 2v2 remain short rosters but launch through the same depot opening', async()=>{
  const f=await setup();
  for (const teamSize of [1,2]) {
    const flow=enterMatch(f,'turf','depot',{teamSize});
    const {m,until}=flow;
    try {
      assert.equal(m.actors.length,teamSize*2);
      until(577); assert.ok(m.actors.every(a=>a.s3.squidSpawn?.phase==='aim' && a.s3.squidSpawn.target));
      until(578); assert.ok(m.actors.every(a=>a.s3.squidSpawn?.phase==='flight'));
      until(650); assert.ok(m.actors.every(a=>a.alive && a.grounded && !a.s3.squidSpawn));
    } finally {flow.stop();}
  }
});
test('eight-player Boss preserves coop teams and the original AI tick count at GO on all supported legacy maps', async()=>{
  const f=await setup();
  for (const map of ['tidewater','kelpline','halyard']) {
    const flow=enterMatch(f,'boss',map), {m,rig,ticks,cues,until}=flow;
    try {
      assert.ok(m.actors.length===8 && m.actors.every(a=>a.team===0));
      assert.equal(new Set(m.actors.map(a=>posKey(a.pos))).size,8);
      assert.equal(new Set(m.actors.filter(a=>a.isBot).map(a=>posKey(a.s3.squidSpawn.target))).size,7, map);
      assert.deepEqual(cues.slice(0,2),[false,null],'Boss retains its own music');
      until(209); assert.equal(rig._turfIntro.shot.name,'opponent');
      const {camera}=rig, boss=f.G.match.boss;
      assert.ok(camera.position.distanceTo(boss.pos) < 17,'second shot frames Boss, not an empty opposing pad');
      until(577); assert.equal(m.state,'intro'); assert.equal(m.time,240);
      assert.equal(ticks.length,432); assert.ok(ticks.every(([state,dt])=>state==='intro'&&dt===1/60));
      until(578); assert.equal(m.state,'playing'); assert.deepEqual(ticks[432],['playing',1/60]);
      assert.ok(m.actors.every(a=>a.s3.squidSpawn?.phase==='flight'));
      until(650); assert.ok(m.actors.every(a=>a.alive && a.grounded && !a.s3.squidSpawn));
      m.local.splat(null); m.local.respawn();
      assert.equal(m.local.s3.squidSpawn,undefined,'Boss midmatch respawn remains grounded');
    } finally {flow.stop();}
  }
});

test('actual Boss model rises inside the opponent cut and reaches GO on the original AI clock',async()=>{
  const f=await setup();
  const flow=enterMatch(f,'boss','tidewater',{bossModule:{BossMode:f.BossMode,BOSS_MODE:f.BOSS_MODE}});
  const {m,rig,until}=flow, b=m.boss, reveals=[];
  const off=f.on('boss:intro', e=>{ reveals.push(e); });
  try {
    until(208); assert.equal(rig._turfIntro.shot.name,'friendly'); assert.equal(b.model.root.visible,false);
    until(209); assert.equal(rig._turfIntro.shot.name,'opponent'); assert.equal(b.model.root.visible,true);
    assert.equal(b.anim,1); assert.equal(reveals.length,1); assert.equal(reveals[0].dur,190/60);
    until(398); assert.equal(b.anim,1);
    until(399); assert.equal(rig._turfIntro.shot.name,'spawn'); assert.equal(b.anim,0);
    until(577); assert.equal(m.state,'intro'); assert.equal(b.move,null);
    assert.ok(Math.abs(b.bt-432/60)<1e-9);
    until(578); assert.equal(m.state,'playing'); assert.ok(Math.abs(b.bt-433/60)<1e-9);
  } finally { off(); flow.stop(); }
});
