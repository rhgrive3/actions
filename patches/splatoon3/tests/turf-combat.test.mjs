import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './source-fixture.mjs';
import {installTurfCombatGate,turfCombatAllowed} from '../runtime/turf-combat.mjs';
async function rig(){const f=await fixture();installTurfCombatGate(f);const a=f.make(),v=f.make();a.team=0;v.team=1;v.invuln=0;a.invuln=0;f.G.actors=[a,v];f.G.match={mode:'turf',state:'playing',time:1,playing(){return this.state==='playing';}};f.G.camera={position:new f.THREE.Vector3(0,4,4)};return {...f,a,v};}
test('#976 all damage sources and direct splat refuse post-deadline HP/death/stat mutations',async()=>{
 const f=await rig(),{a,v}=f;f.G.match.state='finish';f.G.match.time=0;
 const before=JSON.stringify([v.hp,v.alive,v.stats,a.stats]);let events=0;f.on('damage',()=>events++);f.on('splatted',()=>events++);
 for(const source of ['shooter','bomb','storm','roller','trizooka','ink']){v.damage(1000,a,source);f.Projectiles.prototype.applyHit.call({},a,v,1000,source);}
 v.splat(null,'water');f.tick(v,120);
 assert.equal(JSON.stringify([v.hp,v.alive,v.stats,a.stats]),before);assert.equal(events,0);
});
test('#976 final legal interval still applies exactly once; later hit cannot kill',async()=>{
 const f=await rig();f.G.match.time=0;f.G.match.s3DeadlineStep=true;f.v.damage(20,f.a,'shooter');assert.equal(f.v.hp,80);
 f.G.match.s3DeadlineStep=false;f.v.damage(200,f.a,'bomb');assert.equal(f.v.hp,80);assert.equal(f.v.alive,true);
 f.G.match.state='finish';f.v.lastDamage=10;f.updateResources(f.v,1);assert.equal(f.v.hp,80,'finish does not silently heal either');
});
test('#976 real bomb/cloud presentation continues without damage after TIME UP',async()=>{
 const f=await rig(),ps=new f.Projectiles(new f.THREE.Scene());f.G.projectiles=ps;f.G.match.state='finish';f.G.match.time=0;
 let paint=0;f.G.paint.splat=()=>{paint++;return 1;};f.v.pos.set(0,0,0);f.a.pos.set(10,0,0);
 const b={owner:f.a,team:0,pos:new f.THREE.Vector3(0,.1,0)};
 ps._explodeBomb(b);ps._spawnCloud({...b,dir:new f.THREE.Vector3(0,0,1)});
 for(let i=0;i<30;i++)ps._updateClouds(1/60);
 assert.ok(paint>0,'visual paint/FX still advances');assert.equal(f.v.hp,100);assert.equal(f.v.alive,true);assert.equal(f.v.stats.deaths,0);assert.ok(ps.clouds.length>0);ps.clear();
});
test('#976 authoritative wrappers block late network splats/hits but preserve Boss/range/attract',async()=>{
 const f=await rig();f.G.match.state='finish';f.G.match.time=0;
 f.NetMatch.prototype._remoteSplat.call({},f.v,f.a,'shooter');f.NetMatch.prototype._hit.call({},{});assert.equal(f.v.alive,true);
 for(const override of [{bossMode:{}},{mode:'range'},{attract:true}]){const m=f.G.match;Object.assign(m,override);assert.equal(turfCombatAllowed(f.G),true);for(const k of Object.keys(override))delete m[k];m.mode='turf';}
 f.G.match.bossMode={};f.v.damage(20,f.a);assert.equal(f.v.hp,80);
});
test('#976 legacy callers without a Turf state retain normal damage',async()=>{const f=await rig();f.G.match={playing:()=>true};f.v.damage(20,f.a);assert.equal(f.v.hp,80);});

async function deadlineRig() {
  const f = await fixture({
    productionComposition: true,
    extraExports: `
      export { Match } from './inkwave-public/src/game/match.js';
      export { installTurfCombatGate } from './patches/splatoon3/runtime/turf-combat.mjs';
      export { simulateMatchInterval } from './patches/splatoon3/runtime/turf-finish.mjs';
      export { hasPendingLethal } from './patches/splatoon3/runtime/damage-timing.mjs';
    `,
  });
  f.installTurfCombatGate(f);
  const { G, THREE } = f, a = f.make(), v = f.make(), control = f.make();
  a.team = 0;
  v.team = control.team = 1;
  a.invuln = v.invuln = control.invuln = 0;
  a.pos.set(-12, 0, 0);
  v.pos.set(0, 0, 0);
  control.pos.set(12, 0, 0);
  G.camera = { position: new THREE.Vector3(0, 4, 4) };
  G.level = new f.Level({
    bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    spawnPads: [[-16, 0, 0], [16, 0, 0]],
    spawnBarrier: 0,
    half: [],
    single: [{ kind: 'box', min: [-20, -.5, -20], max: [20, 0, 20] }],
  });
  G.physics = new f.Physics(G.level);
  class CpuPaint extends f.PaintSystem {
    _initGPU() { this.quads = 0; }
    _pushQuad() {}
  }
  const paint = G.paint = new CpuPaint(null, G.level, { atlasSize: 256, maxDensity: 4, cell: .25 });
  return { ...f, a, v, control, paint };
}

const fixedTick = 1 / 60;
async function runDeadline({ remaining, impact, amount = 500, online = false }) {
  const f = await deadlineRig(), { G, a, v, control, paint } = f;
  const m = G.match = new f.Match({ duration: remaining });
  m.actors = G.actors = [a, v, control];
  if (online) G.netm = { isHost: true, commitDeadlinePaint() {} };
  m.setState('playing');
  m.time = remaining;

  let flight = 0, admitted, splattedEvents = 0;
  const gridBefore = Array.from(paint.grid);
  f.on('splatted', ({ victim }) => {
    if (victim !== v) return;
    splattedEvents++;
    if (paint.s3Sealed === m) {
      assert.equal(control.damage(500, a, 'shooter'), false, 'no reentrant damage during settlement');
      control.splat(a, 'bomb');
      assert.equal(control.alive, true, 'the exception belongs to exactly the pending victim');
    }
  });
  G.projectiles.update = span => {
    flight += span;
    if (admitted === undefined && flight >= impact) {
      const before = v.hp;
      admitted = {
        state: m.state,
        lethal: v.damage(amount, a, 'shooter'),
        hpBefore: before,
        hpAfter: v.hp,
      };
    }
  };
  for (let i = 0; i < 3; i++) {
    G.time += fixedTick;
    f.simulateMatchInterval(m, fixedTick, G, false, false);
  }
  return { ...f, admitted, m, splattedEvents, gridBefore };
}

test('an offline lethal already admitted in the last fractional Turf tick is credited without post-horn ink', async () => {
  const f = await runDeadline({ remaining: fixedTick / 2, impact: fixedTick / 4 });
  assert.equal(f.admitted.state, 'playing');
  assert.equal(f.admitted.lethal, true);
  assert.ok(f.admitted.hpAfter < 0);
  assert.equal(f.m.state, 'finish');
  assert.equal(f.v.hp, 0);
  assert.equal(f.v.alive, false);
  assert.equal(f.a.stats.splats, 1);
  assert.equal(f.v.stats.deaths, 1);
  assert.equal(f.splattedEvents, 1);
  assert.equal(f.hasPendingLethal(f.v), false);
  assert.deepEqual(Array.from(f.paint.grid), f.gridBefore, 'no last-frame death ink changes the frozen floor');
  assert.equal(f.a.stats.turf, 0, 'there is no turf credit for a sealed stamp');
  assert.deepEqual(Array.from(f.m.s3FinishCoverage), [0, 0]);
});

test('ending the match preserves normal earlier kills and denies later hits; nonlethal and online cases are not converted', async () => {
  const earlier = await runDeadline({ remaining: 2 * fixedTick, impact: fixedTick / 4 });
  assert.equal(earlier.a.stats.splats, 1);
  assert.equal(earlier.v.stats.deaths, 1);
  assert.equal(earlier.splattedEvents, 1);
  assert.ok(earlier.paint.grid.some(Boolean), 'normal in-play death still paints');
  const late = await runDeadline({ remaining: fixedTick / 2, impact: 3 * fixedTick / 4 });
  assert.equal(late.admitted.state, 'finish');
  assert.equal(late.admitted.lethal, false);
  assert.equal(late.admitted.hpBefore, late.admitted.hpAfter);
  assert.equal(late.hasPendingLethal(late.v), false);
  assert.equal(late.v.alive, true);
  const nonlethal = await runDeadline({ remaining: fixedTick / 2, impact: fixedTick / 4, amount: 25 });
  assert.equal(nonlethal.admitted.state, 'playing');
  assert.ok(nonlethal.admitted.hpAfter < nonlethal.admitted.hpBefore);
  assert.equal(nonlethal.v.alive, true);
  assert.equal(nonlethal.a.stats.splats, 0);
  const online = await runDeadline({ remaining: fixedTick / 2, impact: fixedTick / 4, online: true });
  assert.equal(online.admitted.lethal, true);
  assert.equal(online.v.alive, true, 'online ownership/settlement is outside this fix');
  assert.equal(online.a.stats.splats, 0);
});
