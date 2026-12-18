// The immutable 035 corpus predates #2153's lower Splatling carry brace.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Exact 60 Hz fixture launches on the reviewed #2153 pose, before and
// independently of substitution for the old evidence. Only tick, live origin
// and direction are pinned here; the historic corpus still owns all other rows.
const ACTIVE = new Map([
 ['s3-spinner-quick',[11,'5db29ce7c3eeea8f1967a26327d731ce5d00fa3aa17ea2c73da4ac68c51e6d2a']],
 ['splatling',[11,'0a859b77189e41eb08604ebc560ba83e7ba9c795cdeb364107dc99e237084aad']],
 ['s3-spinner-hyper',[11,'69262e59f8db2fca4fdf90def4861fa5af9af03c02b0cd0c9f9c116ba7de69a9']],
 ['s3-spinner-downpour',[13,'90c84d16914cb2d6368d025ac221a3160f0eb38f4f90d86d79bfdcc8e5d1cf5c']],
 ['s3-spinner-serein',[11,'57eb6d1273b0fc02d1670fba2ef945f274f99a2997aef5ee06a56f0d5e28818b']],
 ['s3-spinner-hypershort',[15,'dbb514ce2f2364d89f84fa87d3c66408d3991a441606af7a09cf23f9ab428c55']],
]);
export const splatlingBraceIds=[...ACTIVE.keys()];
const CARRY_SOCKET="    const gun = this.weapon;\n    if (gun?.s3CarryGrip) gun.def.handL.pos.copy(gun.s3CarryGrip);\n";
const LOW_BRACE="      // The heavy cluster hangs to the right of the lead leg. Cap the\n      // overlapping charge/burst weights so release cannot double the bend.\n      const hold = Math.min(1, this.spinW + this.streamW) * k * (1 - this.bombSwap);\n      if (hold > 0 && gun?.def?.handL) {\n        // Give this instance its own moving socket. The reach solver, native\n        // hand IK and handoff must all use the very same top handle position.\n        if (!gun.s3CarryGrip) {\n          const { handL } = gun.def;\n          gun.s3CarryGrip = handL.pos;\n          gun.def = { ...gun.def, handL: { ...handL, pos: handL.pos.clone() } };\n        }\n        gun.def.handL.pos.y += .16 * hold;\n        gun.def.handL.pos.z -= .06 * hold;\n      }\n      A[C.ANC] -= .145 * hold;\n      A[C.ANC + 1] -= .165 * hold;\n      A[C.SPINE] += .48 * hold;\n      A[C.NECK] -= .24 * hold;\n      A[C.ANCR] += .08 * hold;\n";

export function adaptPriorSplatlingBrace(rel,source) {
 if(rel!=='patches/splatoon3/runtime/weapon-detail-motion.mjs')return source;
 for (const change of [CARRY_SOCKET,LOW_BRACE]) {
  assert.equal(source.split(change).length,2,'expected exactly one matching #2153 brace change');
  source=source.replace(change,'');
 }
 return source;
}

// Independent readback of the native Character origin at emission, not an
// observation of the projectile's own position substituted for its socket.
export function inspectSplatlingSocket({tick,a,THREE,G}) {
 const physical=a.character.getMuzzle(new THREE.Vector3()),ready=a.character.aimReady(),sight=a.pos.clone();
 sight.y+=1.05;
 assert.ok(a.form==='kid'&&a.grounded&&ready>=0&&ready<=1);
 if(ready<.98){
  const ideal=new THREE.Vector3();
  if(a.character.getAimMuzzle(ideal,a.aimPitch))physical.lerp(ideal,1-ready);
 }
 assert.ok(physical.distanceToSquared(sight)<=2.5&&G.physics.los(sight,physical),
  'standstill Splatling fixture uses unobstructed native muzzle, not fallback');
 return {tick,origin:Array.from(physical.toArray()),aim:Array.from(a.aimPoint.toArray())};
}
const quant=v=>v.map(x=>Math.round(x*100)/100+0);
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const error=(a,b)=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])));
const angle=v=>[Math.atan2(v[0],v[2]),Math.atan2(v[1],Math.hypot(v[0],v[2]))];
const isShot=(e,id)=>e[1]==='p'&&e[3]==='shot'&&e[4]===id;
const isFire=(e,id)=>e[1]==='ev'&&e[2]==='weapon:fire'&&e[3]?.weapon===id;
export function assertCurrentSplatlingBrace(t,captured,impacts) {
 const {id}=t;assert.ok(ACTIVE.has(id),id+' not a #2153 Splatling');
 const [expected,sha]=ACTIVE.get(id),digest=createHash('sha256');
 const frames=t.frames.filter(f=>f.births.length),rows=t.packets.flatMap(p=>p.e||[]);
 const ends=rows.filter(e=>e[1]==='pe');
 if(id==='splatling'){
  assert.equal(ends.length,expected,id+' terminal reports');assert.equal(impacts.length,expected,id+' live impact count');
  for(const [i,e] of ends.entries()){
   const hit=impacts[i],b=frames[i].wireBirths[0];
   assert.ok(e.length===10&&e[2]===1&&e[3]===b.netId&&e[4]===1,id+' same owner projectile ends at target');
   assert.equal(hit.tick,e.at(-2));assert.equal(hit.victim,2);assert.equal(hit.kind,'shot');assert.equal(hit.team,0);
   assert.deepEqual(e.slice(5,8),hit.pos);
  }
 } else assert.equal(ends.filter(e=>e[4]===1).length,0,id+' no actor-hit terminal coordinates');
 const shots=rows.filter(e=>isShot(e,id)),fires=rows.filter(e=>isFire(e,id));
 for(const list of [frames,shots,fires,captured]) assert.equal(list.length,expected,id+' number of rounds');
 for (const [i,f] of frames.entries()) {
  const label=id+' t'+f.tick, shot=shots[i], event=fires[i], socket=captured[i];
  for (const key of ['births','wireBirths','fires'])assert.equal(f[key].length,1,label+' '+key);
  const [b]=f.births,[w]=f.wireBirths,[e]=f.fires;
  assert.ok(vector(b.pos)&&vector(b.velocity)&&vector(e.dir),label+' finite vectors');
  assert.equal(socket.tick,f.tick);assert.equal(shot.at(-2),f.tick);assert.equal(event.at(-2),f.tick);
  assert.ok(error(socket.origin,b.pos)<1e-12,label+' from the live native socket');
  assert.deepEqual(b.pos,e.muzzle);assert.deepEqual(w.pos,b.pos);assert.deepEqual(w.velocity,b.velocity);
  const speed=Math.hypot(...b.velocity);
  assert.ok(speed>0&&error(b.velocity.map(x=>x/speed),e.dir)<1e-12,label+' direction matches physics');
  assert.ok(error(angle(socket.aim.map((x,j)=>x-b.pos[j])),angle(e.dir))<Math.PI/30,label+' follows fixed aim within sampled spread');
  assert.deepEqual(shot.slice(5,8),quant(b.pos));assert.deepEqual(shot.slice(8,11),b.velocity);
  assert.deepEqual(event[3].muzzle,quant(e.muzzle));assert.deepEqual(event[3].dir,quant(e.dir));
  digest.update(JSON.stringify([f.tick,b.pos,e.dir]));
 }
 assert.equal(digest.digest('hex'),sha,id+' exact live #2153 origin/direction for all seeded rounds');
}

// Replace only the proven coordinate fields, never whole current trace rows,
// before the original immutable all-65 byte comparison. Old coordinates
// come from the actual native pre-brace path, not from the frozen fixture file.
export function restorePriorSplatlingCoordinates(t,prior) {
 const {id}=t;assert.ok(ACTIVE.has(id));assert.equal(prior.id,id);
 const replace=(a,b,keys)=>{for(const key of keys){
  assert.ok(vector(a[key])&&vector(b[key]),id+' '+key+' must be a finite vector');
  a[key]=b[key];
 }};
 assert.equal(t.frames.length,prior.frames.length);assert.equal(t.packets.length,prior.packets.length);
 for(const [i,f] of t.frames.entries()) {
  const old=prior.frames[i];
  for(const [key,fields] of [['births',['pos','velocity']],['wireBirths',['pos','velocity']],['fires',['muzzle','dir']]]) {
   assert.equal(f[key].length,old[key].length,id+' '+key+' lengths');
   for(let j=0;j<f[key].length;j++){
    const a=f[key][j],b=old[key][j];
    if (key==='fires') assert.ok(a.weapon===id&&b.weapon===id,id+' fire identity');
    else assert.ok(a.wid===id&&b.wid===id&&a.owner===1&&b.owner===1&&a.type==='shot'&&b.type==='shot',id+' projectile identity');
    // #2153 rotates the velocity vector, but did not change shot speed or RNG.
    if (key!=='fires'&&vector(a.velocity)&&vector(b.velocity))
     assert.ok(Math.abs(Math.hypot(...a.velocity)-Math.hypot(...b.velocity))<1e-10,id+' projectile speed drift');
    replace(a,b,fields);
   }
  }
 }
 for(const [i,p] of t.packets.entries()) {
  const old=prior.packets[i].e||[],rows=p.e||[];
  assert.equal(rows.length,old.length,id+' wire event count');
  for(const [j,e] of rows.entries()) {
   const b=old[j];
   if(isShot(e,id)){
    assert.ok(isShot(b,id));assert.equal(e.length,b.length);
    for(let k=5;k<=10;k++){
     assert.ok(Number.isFinite(e[k])&&Number.isFinite(b[k]));e[k]=b[k];
    }
   }else if(id==='splatling'&&e[1]==='pe'&&e[2]===1&&e[4]===1){
    assert.ok(e.length===10&&b.length===10&&b[1]==='pe'&&b[2]===1&&b[3]===e[3]&&b[4]===1);
    for(let k=5;k<=7;k++){assert.ok(Number.isFinite(e[k])&&Number.isFinite(b[k]));e[k]=b[k];}
   }else if(isFire(e,id)){
    assert.ok(isFire(b,id));replace(e[3],b[3],['muzzle','dir']);
   }
  }
 }
 assert.ok(JSON.stringify(t)===JSON.stringify(prior),id+' non-coordinate trace drift');
}
