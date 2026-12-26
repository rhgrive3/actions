import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { turfPoints } from '../runtime/special-paint-rate.mjs';

const step = 1 / 60;
const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, getRenderTarget: () => null, setRenderTarget() {},
  getClearColor: c => c, getClearAlpha: () => 1, setClearColor() {}, clear() {}, render() {} };
const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, vmMathRandom: () => .375,
  extraExports: "export { Match } from './inkwave-public/src/game/match.js';" });
const { G, THREE } = f;
f.installClock({ G });

function launch(atFrame = 30) {
  G.level = new f.Level({ bounds: { minX:-28,maxX:28,minZ:-28,maxZ:28 }, spawnPads: [[0,0,-19],[0,0,19]], spawnBarrier: 0, half: [],
    single: [{ kind:'box',min:[-28,-.25,-28],max:[28,0,28] }] });
  Object.assign(G, { physics: new f.Physics(G.level), scene: new THREE.Scene(), time: 0, mode: 'match', actors: [], netm: null,
    camera: { position: new THREE.Vector3(0,4,-10) } });
  const paint = G.paint = new f.PaintSystem(renderer, G.level, { atlasSize: 1024, maxDensity: 12, cell: .25 });
  const projectiles = G.projectiles = new f.Projectiles(G.scene);
  const match = G.match = new f.Match({ mode:'turf',duration:180 });
  match.setState('playing');
  const actor = f.make('shooter'); actor.weapon={...actor.weapon,special:'booyahBomb',specialCost:100}; actor.special=100;
  actor.team=1;actor.isLocal=true;actor.pos.set(0,0,-9);actor.character.root.position.copy(actor.pos);
  actor.aimYaw=0;actor.aimPitch=-.65;actor.aimDir.set(0,Math.sin(-.65),Math.cos(-.65));
  match.actors=G.actors;match.local=actor;
  const game=G.game={match,input:{padPressed:new Set(),pollPad(){},endFrame(){}},rig:{mode:'follow',target:actor},_padMenus(){},_updateAttract(){}};
  const rows=[],off=f.on('turf',e=>{if(e.actor===actor)rows.push({area:e.area,state:match.state,stats:actor.stats.turf,at:G.time});});
  const run=dt=>f.runSimulation(game,dt);
  actor.intent.special=true;
  run(step); actor.intent.special=false;
  assert.equal(actor.specialActive.id,'booyahBomb');
  let toss=false,blast;
  for(let n=1;n<695;n++) {
    if(actor._s3AllSpecialState?.phase==='ready'&&!toss){ actor.intent.fire=true;toss=true; }
    else actor.intent.fire=false;
    run(step);
    blast=projectiles._s3AllSpecialObjects?.find(o=>o.owner===actor&&o.kind==='booyahBlast');
    if(blast)break;
  }
  assert.ok(toss&&blast,'real Booyah gauge, charging, fire queue, flight and collision create the blast');
  while((blast.frameCount ?? 0)<atFrame)run(step);
  assert.ok(actor.stats.turf>0, "the native projectile has already made its small real impact paint");
  return {rows,blast,run,actor,match,paint,dispose(){off();projectiles.clear();paint.dispose();}};
}


// The burst itself was thrown normally. Place the horn around its already
// active growth sequence, not around a synthetic call to addTurfNoSpecial.
const outcomes = [
  { phase: 30, legal: .5, frozen: 1130, after: 1130 },
  { phase: 32, legal: 1, frozen: 2254, after: 2319 },
  { phase: 34, legal: 1, frozen: 6090, after: 6203 },
  { phase: 35, legal: 1, frozen: 9253, after: 9388 },
  { phase: 30, legal: 54, frozen: 9388, after: 9388 },
];
for (const hz of [30, 60, 120, 144]) test(`a real Booyah Bomb stops credit, not existing growth, at the Turf horn (${hz} Hz)`, () => {
  for (const { phase, legal, frozen, after } of outcomes) {
    const x = launch(phase);
    let finish;
    const off = f.on('match:state', e => { if (e.match === x.match && e.state === 'finish') {
      finish = { cells: x.paint.counts[1], area: x.actor.stats.turf, frame: x.blast.frameCount };
    } });
    try {
      x.match.time = legal * step;
      for (let i = 0; i < 4 * hz; i++) x.run(1 / hz);
      assert.deepEqual(finish, { cells: frozen, area: frozen / 16, frame: phase + Math.floor(legal) },
        'the last legal stamp and its paint credit still commit before the horn');
      assert.equal(x.paint.counts[1], after, 'existing late animation and ownership are unchanged');
      assert.equal(x.blast.frameCount, 120, 'the detached special presentation still completes');
      assert.equal(x.match.result.winner, 1);
      assert.equal(Math.round(x.match.result.coverage[1] * x.paint.turfTotal), frozen, 'team result remains frozen');
      assert.equal(x.actor.stats.turf, finish.area, 'late growth cannot add personal turf or result XP');
      assert.equal(turfPoints(x.actor.stats.turf), turfPoints(finish.area));
      assert.ok(x.rows.every(row => row.state === 'playing'), 'no late turf event');
    } finally { off(); x.dispose(); }
  }
});

test('no-special credit keeps its existing permitted modes and never grants Special', () => {
  const x = launch(30);
  try {
    const a=x.actor,match=x.match;
    const area=a.stats.turf,gauge=a.special;
    const trial=[
      { mode:'turf', state:'finish', time:0, allowed:false },
      { mode:'turf', state:'playing', time:0, s3DeadlineStep:true, allowed:true },
      { mode:'zones',state:'playing',time:0,ranked:{overtime:true},allowed:true },
      { mode:'zones',state:'finish',time:0,ranked:{overtime:true},allowed:false },
      { mode:'boss', state:'finish', time:0, bossMode:{}, allowed:true },
      { mode:'range', state:'finish', time:0, allowed:true },
    ];
    let expected=area;
    for (const { allowed, ...opts } of trial) {
      Object.assign(match,{ranked:null,bossMode:null,s3DeadlineStep:false},opts);
      a.addTurfNoSpecial(1);
      assert.equal(a.stats.turf,expected+=Number(allowed),JSON.stringify(opts));
      assert.equal(a.special,gauge);
    }
  } finally { x.dispose(); }
});
