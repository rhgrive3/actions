import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './source-fixture.mjs';

const STEP = 1 / 60;
const rad = degrees => degrees * Math.PI / 180;
const near = (x,y) => Math.abs(x-y) < 1e-8;

// Expose the existing receipt consumer within this test realm only. The same
// property is stable in both source and production-minified runtime.
function exposeView(rel, source) {
  if (rel !== 'patches/splatoon3/runtime/match-view.mjs') return source;
  const at = source.indexOf('._workerWallDrop');
  assert.ok(at >= 0 && at === source.lastIndexOf('._workerWallDrop'));
  const owner = [...source.slice(0,at).matchAll(/\bfunction\s+([\w$]+)\s*\(/g)].at(-1)?.[1];
  assert.ok(owner);
  return source + '\nexport {' + owner + ' as receiptProjectiles};';
}

test('a wall in the first snapshot cannot bend or replay firing FX; projectile and atlas owners remain separate', async () => {
  const f = await fixture({
    fullRuntime: true, productionComposition: true, realProjectiles: true, vmMathRandom: () => .37,
    adaptRuntime: exposeView, adaptEmittedRuntime: exposeView,
    extraExports: `
      export { receiptProjectiles } from './patches/splatoon3/runtime/match-view.mjs';
      export { packWeaponShot, snapshotWeaponShot } from './patches/splatoon3/runtime/match-weapon-view.mjs';
      export { wallDropView } from './patches/splatoon3/runtime/match-bridge.mjs';
    `,
  });
  const { G, THREE } = f, V = (...xyz) => new THREE.Vector3(...xyz);
  const cases = ['launch','air','early-contact','timely-batch','old-row','late-row','floor'];
  for (const yaw of [0,31]) for (const family of ['shooter','splatling','dualies']) for (const condition of cases) {
    const label = `${family}/${yaw}/${condition}`;
    const floor = condition === 'floor' ? 3.84 : -4;
    const wall = !['launch','air','floor'].includes(condition);
    const blocks = [{kind:'box',min:[-15,floor-.5,-15],max:[15,floor,15]}];
    if (wall) blocks.push({kind:'obox',center:[0,4,1.28],size:[12,12,1],rotY:yaw});
    const level = new f.Level({id:'muzzle-wall-qa',bounds:{minX:-20,maxX:20,minZ:-20,maxZ:20},
      spawnPads:[[-10,0,-10],[10,0,10]],spawnBarrier:0,single:blocks,half:[]});
    const authority = new f.Projectiles(new THREE.Scene());
    const view = new f.Projectiles(new THREE.Scene());
    // Match Worker's sim has no draw. Its frame can cross the wall before
    // the display receives any shot object or sees its original velocity.
    authority._draw = () => {};
    view._viewLag = 2;
    const stamps = [];
    Object.assign(G, { time:0,level,physics:new f.Physics(level),projectiles:authority,
      settings:{quality:'high',shadows:false},camera:new THREE.PerspectiveCamera(),
      actors:[],netm:null,audio:null,fx:null,paint:{splat(point,r,team,opts){stamps.push({kind:opts?.kind,r});return 0;}} });
    G.camera.position.set(0,4,-1);
    const actor=f.make(family);actor.pos.set(0,2.95,0);actor.character.root.position.copy(actor.pos);
    actor.grounded=true;actor.form='kid';
    actor.aimYaw=rad(yaw===0?0:19);actor.aimPitch=rad(floor>0?-40:0);
    actor.aimDir.set(Math.sin(actor.aimYaw)*Math.cos(actor.aimPitch),Math.sin(actor.aimPitch),Math.cos(actor.aimYaw)*Math.cos(actor.aimPitch));
    actor.aimPoint.copy(actor.pos).add(V(0,1.05,0)).addScaledVector(actor.aimDir,40);
    const m=G.match={actors:[actor],local:actor,playing:()=>true,canRespawn:()=>false};
    if(family==='shooter')authority.fireShooter(actor,actor.weapon,0);
    else if(family==='splatling')authority.fireSplatling(actor,actor.weapon,0);
    else authority.fireDualies(actor,actor.weapon,0,yaw?1:0);
    const shot=authority.list.at(-1), aim=shot.vel.clone().normalize();
    const tick=()=>{G.time+=STEP;authority.update(STEP);};
    if(condition!=='launch')tick();
    assert.equal(!!shot.fidelityWallDrop,wall,label);
    assert.equal(authority.list.includes(shot),condition!=='floor',label);
    if(condition==='timely-batch'){tick();tick();}
    if(condition==='late-row')for(let i=0;i<7;i++)tick();
    try {
      const bearing=f.wallDropView(shot);
      if(condition==='late-row')assert.deepEqual(Object.keys(bearing),['frame','x','y','z'],label);
      if(condition==='old-row')for(const key of ['muzzleX','muzzleY','muzzleZ'])delete bearing[key];
      const before = {pos:shot.pos.toArray(),vel:shot.vel.toArray(),age:shot.age,stamps:stamps.length};
      const packet={flight:authority.inkFlight.time,shots:condition==='floor'?[]:[{
        id:1,owner:0,body:f.packWeaponShot(shot),weaponVisual:f.snapshotWeaponShot(shot),wallDrop:bearing,
      }]};
      G.projectiles=view;
      f.receiptProjectiles(G,m,structuredClone(packet));
      const shape=view._s3Shapes,loop=shape?.splashLoops.get(actor),sheet=shape?.sheets.bursts[0],
        bead=view.shooterMuzzleDroplets?.pool.find(b=>b.owner===actor);
      const effect=family==='shooter'?loop:family==='splatling'?bead:sheet;
      const fresh=!['old-row','late-row','floor'].includes(condition);
      assert.equal(Boolean(effect),fresh,label);
      if(fresh){
        assert.ok(V(effect.dir.x,effect.dir.y,effect.dir.z).dot(aim)>1-1e-10,label);
        assert.ok(near(family==='shooter'?effect.fired:family==='splatling'?effect.t:effect.t0,family==='dualies'?STEP:0),label);
      }
      if (condition==='early-contact'||condition==='timely-batch') {
        assert.ok(Number.isFinite(bearing.muzzleX+bearing.muzzleY+bearing.muzzleZ),label);
        assert.ok(V(bearing.muzzleX,bearing.muzzleY,bearing.muzzleZ).normalize().dot(aim)>1-1e-10,label);
      }
      view.drawTimedShapes();
      if(wall){
        const mat=new THREE.Matrix4();
        assert.equal(view.s3ShapeCounts.body,1,label);
        view._s3Shapes.body.getMatrixAt(0,mat);
        assert.ok(near(V().setFromMatrixColumn(mat,2).normalize().y,-1),label);
        assert.ok(Math.abs(view._s3Shapes.bodyData.array[0]-1.1)<1e-6,label);
      }
      const beads=view.shooterMuzzleDroplets?.emitted,bursts=shape?.sheets.bursts.length;
      f.receiptProjectiles(G,m,structuredClone(packet));
      assert.equal(view.shooterMuzzleDroplets?.emitted,beads,label+' must not repeat beads');
      assert.equal(shape?.sheets.bursts.length,bursts,label+' must not repeat firing sheets');
      assert.deepEqual({pos:shot.pos.toArray(),vel:shot.vel.toArray(),age:shot.age,stamps:stamps.length},before,label);
    } finally {
      authority.clear();view.clear();authority.disposeVisuals();view.disposeVisuals();
    }
  }
});
