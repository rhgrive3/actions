import {fixture} from '../../splatoon3/tests/source-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const setup=()=>fixture({fullRuntime:true,productionComposition:true,extraExports:`export {MAP_LAYOUTS} from './inkwave-public/src/world/maps.js'; export {Match} from './inkwave-public/src/game/match.js'; export {map3ArtColliders} from './inkwave-public/src/world/stages/map3-art.js';`});

test('both Kelpline teams can use the original deck, raised route, balcony and grate', async () => {
  const f=await setup();
  const {G,THREE}=f,ly=f.MAP_LAYOUTS.kelpline;
  G.level=new f.Level(ly,f.map3ArtColliders(ly));G.physics=new f.Physics(G.level);
  const scenarios={
   direct:[[-15,3.6,-33],[-17,3.6,-28],[-16.85,3.6,-24],[-16.85,3.6,-18],[-16,3.6,-13],[-15,3.6,-11.1]],
   raised:[[-15,3.6,-33],[-19.6,3.6,-33],[-19.6,3.6,-32],[-19.6,4.8,-24],[-19.6,4.8,-16],[-19.6,3.6,-12.5],[-19.6,3.6,-11.15],[-15,3.6,-11.1]],
   side:[[-15,3.6,-33],[-19.6,3.6,-33],[-19.6,3.6,-32],[-19.6,4.8,-24],[-19.6,4.8,-19.75],[-21.58,4.8,-19.75],[-23.4,3.6,-19.75],[-24.8,3.6,-19.75]],
   grate:[[-15,3.6,-33],[-19.6,3.6,-33],[-19.6,3.6,-32],[-19.6,4.8,-24],[-19.6,4.8,-23.7],[-21.58,4.8,-23.7],[-24.8,0,-23.7],[-25.5,0,-23.7]],
  };
  for(const hz of [30,60,120])for(const dir of [1,-1])for(const [k,points] of Object.entries(scenarios)){
   const a=f.make('shooter');delete a._integrate;
   a.team=dir<0?1:0;G.actors=[a];G.paint.sample=()=>a.team+1;
   const pos=points[0];a.spawnAt(new THREE.Vector3(pos[0]*dir,pos[1],pos[2]*dir),dir>0?0:Math.PI);
   let target=1;
    let maxY=a.pos.y;
   for(let i=0;i<hz*16 && target<points.length;i++){
     const [x,y,z]=points[target],dx=dir*x-a.pos.x,dz=dir*z-a.pos.z,d=Math.hypot(dx,dz);
     if(d<.19&&Math.abs(a.pos.y-y)<.27&&a.grounded){target++;continue;}
     if(k==='grate'&&target>=6)a.intent.squid=true;
     const m=Math.min(1,d/.9);a.intent.move.set(d?dx/d*m:0,0,d?dz/d*m:0);
     a.update(1/hz);G.time+=1/hz;maxY=Math.max(maxY,a.pos.y);
     assert.ok(a.alive);
   }
   assert.ok(Math.abs(maxY-(k==="direct"?3.6:4.8))<.08, `unexpected floor height: ${k} ${hz}Hz team ${a.team}`);
   assert.equal(target,points.length,`${k}: unresolved waypoint ${target} at ${hz}Hz, team ${a.team}`);
  }
});

test('the kiosk bypass carries four simultaneously swimming actors without a new bottleneck', async () => {
  const f = await setup();
  const { G, THREE, MAP_LAYOUTS, map3ArtColliders, Level, Physics, Match } = f;
  const layout = MAP_LAYOUTS.kelpline;
  G.level = new Level(layout, map3ArtColliders(layout));
  G.physics = new Physics(G.level);
  G.scene = { add() {}, remove() {} };
  for (const side of [1, -1]) for (const hz of [30, 60, 120]) {
    const match = G.match = new Match({ mode: 'turf' });
    match.state = 'playing';
    G.paint.sample = () => side === 1 ? 1 : 2;
    const actors = G.actors = match.actors = Array.from({ length: 4 }, () => f.make('shooter'));
    for (const [i, actor] of actors.entries()) {
      delete actor._integrate;
      delete actor._spawnBarrier;
      actor.team = side === 1 ? 0 : 1;
      const northbound = i % 2;
      const x = northbound ? -16.45 : -17.27;
      const z = (northbound ? -17 : -25) + (i < 2 ? 0 : northbound ? 1.3 : -1.3);
      actor.spawnAt(new THREE.Vector3(x * side, 3.6, z * side), 0);
      actor.intent.move.set(0, 0, (northbound ? -1 : 1) * side);
      actor.intent.squid = true;
    }
    const finished = (a, i) => i % 2 ? a.pos.z * side <= -25 : a.pos.z * side >= -17;
    for (let tick = 0; tick < 5 * hz && !actors.every(finished); tick++) {
      for (const [i, a] of actors.entries()) if (finished(a, i)) a.intent.move.set(0, 0, 0);
      G.time += 1 / hz;
      match.update(1 / hz);
    }
    assert.ok(actors.every(a => a.alive), 'the direct route must remain safe');
    assert.equal(actors.filter(finished).length, 4, `team ${side}, ${hz}Hz swimmers passed`);
  }
});
